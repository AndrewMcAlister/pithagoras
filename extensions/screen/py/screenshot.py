"""take_screenshot - the Windows desktop, as a PNG, for the agent.

The capture engine of the Screen extension (extensions/screen). It takes the
screen with the Win32 GDI API through :mod:`ctypes` and encodes the pixels as a
PNG with :mod:`zlib`, so it needs nothing of Python's standard library's
outside, nothing to install, and no build step. The extension's server half
(src/server/capture.ts) runs it as a command and gives what it says to the chat
and to the model.

Why not PowerShell?
    The classic one-liner (``Graphics.CopyFromScreen`` + ``Bitmap.Save`` inside
    a ``.ps1``) matches Microsoft Defender's signature
    ``HackTool:PowerShell/EmpireGetScreenShot.C``: the script is refused by
    AMSI before a single line runs. Python is not AMSI-instrumented, so the
    same GDI calls are made here instead.

Why not Node?
    Windows has no way to read the screen from plain JavaScript: the calls are
    GDI's, reached from a native addon, which this package would have to build
    where it is installed. Python's ``ctypes`` is a native call without one, and
    a desktop worth capturing is one with Python on it.

Usage as a command (what the server half runs)::

    python py/screenshot.py --json --out-dir <folder>
    python py/screenshot.py --monitor all --scale 0.5 --json
    python py/screenshot.py --list-monitors

It prints one line of JSON: ``ok``, ``path``, ``fileName``, ``mime``,
``format``, ``width``, ``height``, ``sourceWidth``, ``sourceHeight``,
``scale``, ``monitor``, ``monitorCount``, ``bytes`` and ``capturedAt``. With
``--data-url`` it prints a ``data:image/png;base64,…`` URL instead, pixels and
all.

Usage as a library::

    from screenshot import take_screenshot

    shot = take_screenshot(monitor="primary", scale=0.5)
    shot["path"], shot["width"], shot["height"]
"""

from __future__ import annotations

import argparse
import base64
import ctypes
import datetime as _dt
import functools
import json
import os
import struct
import sys
import zlib
from ctypes import wintypes
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple


PNG_MIME = "image/png"
_FILE_PREFIX = "pithagoras-screenshot-"
_MAX_SCALE = 4.0
_MIN_SCALE = 0.05


class ScreenshotError(RuntimeError):
    """Raised when the desktop cannot be captured or the arguments are wrong."""


# ---------------------------------------------------------------------------
# Win32 constants and structures
# ---------------------------------------------------------------------------
_SRCCOPY = 0x00CC0020
_CAPTUREBLT = 0x40000000
_DIB_RGB_COLORS = 0
_BI_RGB = 0
_HALFTONE = 4
_MONITORINFOF_PRIMARY = 0x00000001

_SM_XVIRTUALSCREEN = 76
_SM_YVIRTUALSCREEN = 77
_SM_CXVIRTUALSCREEN = 78
_SM_CYVIRTUALSCREEN = 79

_DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = ctypes.c_void_p(-4)


class _BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wintypes.DWORD),
        ("biWidth", wintypes.LONG),
        ("biHeight", wintypes.LONG),
        ("biPlanes", wintypes.WORD),
        ("biBitCount", wintypes.WORD),
        ("biCompression", wintypes.DWORD),
        ("biSizeImage", wintypes.DWORD),
        ("biXPelsPerMeter", wintypes.LONG),
        ("biYPelsPerMeter", wintypes.LONG),
        ("biClrUsed", wintypes.DWORD),
        ("biClrImportant", wintypes.DWORD),
    ]


class _BITMAPINFO(ctypes.Structure):
    _fields_ = [
        ("bmiHeader", _BITMAPINFOHEADER),
        ("bmiColors", wintypes.DWORD * 3),
    ]


class _MONITORINFOEXW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD),
        ("rcMonitor", wintypes.RECT),
        ("rcWork", wintypes.RECT),
        ("dwFlags", wintypes.DWORD),
        ("szDevice", wintypes.WCHAR * 32),
    ]


_MONITORENUMPROC = ctypes.WINFUNCTYPE(
    wintypes.BOOL,
    wintypes.HMONITOR,
    wintypes.HDC,
    ctypes.POINTER(wintypes.RECT),
    wintypes.LPARAM,
)


# ---------------------------------------------------------------------------
# Win32 plumbing
# ---------------------------------------------------------------------------
@functools.lru_cache(maxsize=1)
def _win32() -> Tuple[Any, Any]:
    """Return (user32, gdi32) with the prototypes the capture path needs."""
    if os.name != "nt":  # pragma: no cover - platform guard
        raise ScreenshotError(
            "take_screenshot currently supports Windows only; "
            f"detected platform {sys.platform!r}."
        )

    user32 = ctypes.WinDLL("user32", use_last_error=True)
    gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)

    user32.GetDC.argtypes = [wintypes.HWND]
    user32.GetDC.restype = wintypes.HDC
    user32.ReleaseDC.argtypes = [wintypes.HWND, wintypes.HDC]
    user32.ReleaseDC.restype = ctypes.c_int
    user32.GetSystemMetrics.argtypes = [ctypes.c_int]
    user32.GetSystemMetrics.restype = ctypes.c_int
    user32.EnumDisplayMonitors.argtypes = [
        wintypes.HDC,
        ctypes.POINTER(wintypes.RECT),
        _MONITORENUMPROC,
        wintypes.LPARAM,
    ]
    user32.EnumDisplayMonitors.restype = wintypes.BOOL
    user32.GetMonitorInfoW.argtypes = [wintypes.HMONITOR, ctypes.POINTER(_MONITORINFOEXW)]
    user32.GetMonitorInfoW.restype = wintypes.BOOL

    gdi32.CreateCompatibleDC.argtypes = [wintypes.HDC]
    gdi32.CreateCompatibleDC.restype = wintypes.HDC
    gdi32.CreateCompatibleBitmap.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int]
    gdi32.CreateCompatibleBitmap.restype = wintypes.HBITMAP
    gdi32.SelectObject.argtypes = [wintypes.HDC, wintypes.HGDIOBJ]
    gdi32.SelectObject.restype = wintypes.HGDIOBJ
    gdi32.BitBlt.argtypes = [
        wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wintypes.HDC, ctypes.c_int, ctypes.c_int, wintypes.DWORD,
    ]
    gdi32.BitBlt.restype = wintypes.BOOL
    gdi32.StretchBlt.argtypes = [
        wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
        wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.DWORD,
    ]
    gdi32.StretchBlt.restype = wintypes.BOOL
    gdi32.SetStretchBltMode.argtypes = [wintypes.HDC, ctypes.c_int]
    gdi32.SetStretchBltMode.restype = ctypes.c_int
    gdi32.SetBrushOrgEx.argtypes = [wintypes.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
    gdi32.SetBrushOrgEx.restype = wintypes.BOOL
    gdi32.GetDIBits.argtypes = [
        wintypes.HDC, wintypes.HBITMAP, wintypes.UINT, wintypes.UINT,
        ctypes.c_void_p, ctypes.POINTER(_BITMAPINFO), wintypes.UINT,
    ]
    gdi32.GetDIBits.restype = ctypes.c_int
    gdi32.DeleteObject.argtypes = [wintypes.HGDIOBJ]
    gdi32.DeleteObject.restype = wintypes.BOOL
    gdi32.DeleteDC.argtypes = [wintypes.HDC]
    gdi32.DeleteDC.restype = wintypes.BOOL

    return user32, gdi32


@functools.lru_cache(maxsize=1)
def _enable_dpi_awareness() -> bool:
    """Make the process DPI aware so captures use real device pixels.

    Without this a 2560x1440 panel at 150% scaling reports ~1706x960 and the
    screenshot is upscaled (blurry), which hurts OCR-style reading by a model.
    """
    user32, _ = _win32()
    try:  # Windows 10 1703+
        setter = user32.SetProcessDpiAwarenessContext
        setter.argtypes = [ctypes.c_void_p]
        setter.restype = wintypes.BOOL
        if setter(_DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2):
            return True
    except AttributeError:
        pass
    try:  # Windows 8.1+
        shcore = ctypes.WinDLL("shcore")
        if shcore.SetProcessDpiAwareness(2) == 0:  # PROCESS_PER_MONITOR_DPI_AWARE
            return True
    except (AttributeError, OSError):
        pass
    try:  # Vista+
        return bool(user32.SetProcessDPIAware())
    except AttributeError:  # pragma: no cover
        return False


def _virtual_screen() -> Tuple[int, int, int, int]:
    user32, _ = _win32()
    left = user32.GetSystemMetrics(_SM_XVIRTUALSCREEN)
    top = user32.GetSystemMetrics(_SM_YVIRTUALSCREEN)
    width = user32.GetSystemMetrics(_SM_CXVIRTUALSCREEN)
    height = user32.GetSystemMetrics(_SM_CYVIRTUALSCREEN)
    if width <= 0 or height <= 0:
        raise ScreenshotError("Could not determine the size of the virtual desktop.")
    return left, top, width, height


def list_monitors() -> List[Dict[str, Any]]:
    """Describe every detected display, primary monitor first.

    Each entry has ``index``, ``device``, ``primary``, ``left``, ``top``,
    ``width``, ``height``. ``index`` is the value accepted by
    :func:`take_screenshot`.
    """
    user32, _ = _win32()
    _enable_dpi_awareness()
    found: List[Dict[str, Any]] = []

    def _callback(hmonitor, hdc, rect, data):  # noqa: ANN001 - Win32 signature
        info = _MONITORINFOEXW()
        info.cbSize = ctypes.sizeof(_MONITORINFOEXW)
        if user32.GetMonitorInfoW(hmonitor, ctypes.byref(info)):
            bounds = info.rcMonitor
            found.append({
                "device": info.szDevice,
                "primary": bool(info.dwFlags & _MONITORINFOF_PRIMARY),
                "left": bounds.left,
                "top": bounds.top,
                "width": bounds.right - bounds.left,
                "height": bounds.bottom - bounds.top,
            })
        return True

    callback = _MONITORENUMPROC(_callback)
    if not user32.EnumDisplayMonitors(None, None, callback, 0):
        raise ScreenshotError("EnumDisplayMonitors failed; no display attached?")
    if not found:
        raise ScreenshotError("No monitors were reported by the operating system.")

    found.sort(key=lambda m: (not m["primary"], m["left"], m["top"]))
    for position, monitor in enumerate(found):
        monitor["index"] = position
    return found


# ---------------------------------------------------------------------------
# Geometry helpers
# ---------------------------------------------------------------------------
def _resolve_bounds(
    monitor: str = "primary",
    index: Optional[int] = None,
    region: Optional[Sequence[int]] = None,
) -> Dict[str, Any]:
    """Work out which rectangle of the desktop to capture."""
    monitors = list_monitors()

    if index is not None:
        position = int(index)
        if not 0 <= position < len(monitors):
            raise ScreenshotError(
                f"monitor index {position} is out of range; detected monitors: "
                f"0..{len(monitors) - 1}"
            )
        chosen = monitors[position]
        left, top = chosen["left"], chosen["top"]
        width, height = chosen["width"], chosen["height"]
        label = str(chosen["device"])
    else:
        choice = str(monitor or "primary").strip().lower()
        if choice == "all":
            left, top, width, height = _virtual_screen()
            label = "all"
        elif choice in ("primary", "secondary"):
            if choice == "secondary":
                secondary = [m for m in monitors if not m["primary"]]
                chosen = secondary[0] if secondary else monitors[0]
            else:
                primary = [m for m in monitors if m["primary"]]
                chosen = primary[0] if primary else monitors[0]
            left, top = chosen["left"], chosen["top"]
            width, height = chosen["width"], chosen["height"]
            label = str(chosen["device"])
        else:
            raise ScreenshotError(
                f"unknown monitor {monitor!r}; use 'primary', 'secondary', 'all' "
                "or pass an index"
            )

    if region is not None:
        try:
            values = [int(v) for v in region]
        except (TypeError, ValueError) as exc:
            raise ScreenshotError(
                "region must be four integers: [x, y, width, height]"
            ) from exc
        if len(values) != 4:
            raise ScreenshotError("region must be four integers: [x, y, width, height]")
        left, top, width, height = values
        if width <= 0 or height <= 0:
            raise ScreenshotError("region width and height must be positive")
        label = "region"

    return {
        "left": int(left),
        "top": int(top),
        "width": int(width),
        "height": int(height),
        "label": label,
        "monitorCount": len(monitors),
    }


def _target_size(width: int, height: int, scale: float, max_width: int) -> Tuple[int, int, float]:
    """Clamp the requested scale and apply the optional width cap."""
    factor = float(scale)
    if factor != factor or factor in (float("inf"), float("-inf")):  # NaN / inf guard
        factor = 1.0
    if max_width and int(max_width) > 0 and width > int(max_width):
        factor = min(factor, int(max_width) / float(width))
    factor = max(_MIN_SCALE, min(_MAX_SCALE, factor))
    return max(1, int(round(width * factor))), max(1, int(round(height * factor))), factor


# ---------------------------------------------------------------------------
# Capture and PNG encoding
# ---------------------------------------------------------------------------
def _capture_bgra(
    left: int,
    top: int,
    width: int,
    height: int,
    target_width: int,
    target_height: int,
) -> Tuple[bytes, int, int]:
    """Blit the desktop rectangle into memory and return top-down BGRA bytes."""
    user32, gdi32 = _win32()
    _enable_dpi_awareness()

    hdc_screen = user32.GetDC(None)
    if not hdc_screen:
        raise ScreenshotError("GetDC failed; is an interactive desktop session available?")

    hdc_memory = None
    handle = None
    previous = None
    try:
        hdc_memory = gdi32.CreateCompatibleDC(hdc_screen)
        if not hdc_memory:
            raise ScreenshotError("CreateCompatibleDC failed")
        handle = gdi32.CreateCompatibleBitmap(hdc_screen, target_width, target_height)
        if not handle:
            raise ScreenshotError("CreateCompatibleBitmap failed")
        previous = gdi32.SelectObject(hdc_memory, handle)

        if target_width == width and target_height == height:
            copied = gdi32.BitBlt(
                hdc_memory, 0, 0, width, height, hdc_screen, left, top,
                _SRCCOPY | _CAPTUREBLT,
            )
        else:
            # GDI does the resampling, so downscaling stays a C-speed operation.
            gdi32.SetStretchBltMode(hdc_memory, _HALFTONE)
            gdi32.SetBrushOrgEx(hdc_memory, 0, 0, None)
            copied = gdi32.StretchBlt(
                hdc_memory, 0, 0, target_width, target_height,
                hdc_screen, left, top, width, height,
                _SRCCOPY | _CAPTUREBLT,
            )
        if not copied:
            raise ScreenshotError(
                f"screen copy failed (Win32 error {ctypes.get_last_error()}); the "
                "session may be locked or running without an interactive desktop"
            )

        # GetDIBits refuses bitmaps that are still selected into a DC.
        gdi32.SelectObject(hdc_memory, previous)
        previous = None

        info = _BITMAPINFO()
        header = info.bmiHeader
        header.biSize = ctypes.sizeof(_BITMAPINFOHEADER)
        header.biWidth = target_width
        header.biHeight = -target_height  # negative height => top-down rows
        header.biPlanes = 1
        header.biBitCount = 32
        header.biCompression = _BI_RGB

        buffer = ctypes.create_string_buffer(target_width * target_height * 4)
        scanned = gdi32.GetDIBits(
            hdc_memory, handle, 0, target_height, buffer, ctypes.byref(info), _DIB_RGB_COLORS
        )
        if not scanned:
            raise ScreenshotError(f"GetDIBits failed (Win32 error {ctypes.get_last_error()})")
        return buffer.raw, target_width, target_height
    finally:
        if previous is not None and hdc_memory:
            gdi32.SelectObject(hdc_memory, previous)
        if handle:
            gdi32.DeleteObject(handle)
        if hdc_memory:
            gdi32.DeleteDC(hdc_memory)
        user32.ReleaseDC(None, hdc_screen)


def _bgra_to_rgb(bgra: bytes) -> bytes:
    """Drop the alpha channel; slice assignment keeps this at C speed."""
    rgb = bytearray(len(bgra) // 4 * 3)
    rgb[0::3] = bgra[2::4]
    rgb[1::3] = bgra[1::4]
    rgb[2::3] = bgra[0::4]
    return bytes(rgb)


def _png_chunk(tag: bytes, payload: bytes) -> bytes:
    return (
        struct.pack(">I", len(payload))
        + tag
        + payload
        + struct.pack(">I", zlib.crc32(tag + payload) & 0xFFFFFFFF)
    )


def _encode_png(rgb: bytes, width: int, height: int) -> bytes:
    """Encode 8-bit RGB pixels as a PNG using only the standard library."""
    stride = width * 3
    if len(rgb) != stride * height:
        raise ScreenshotError("pixel buffer does not match the requested geometry")
    filtered = bytearray()
    for row in range(height):
        filtered.append(0)  # filter type 0 (None); zlib takes care of the rest
        filtered += rgb[row * stride:(row + 1) * stride]

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)  # 8-bit truecolour
    return (
        b"\x89PNG\r\n\x1a\n"
        + _png_chunk(b"IHDR", header)
        + _png_chunk(b"IDAT", zlib.compress(bytes(filtered), 6))
        + _png_chunk(b"IEND", b"")
    )


# ---------------------------------------------------------------------------
# Public tool API
# ---------------------------------------------------------------------------
def take_screenshot(
    monitor: str = "primary",
    index: Optional[int] = None,
    region: Optional[Sequence[int]] = None,
    scale: float = 1.0,
    max_width: int = 0,
    out_dir: Optional[str] = None,
    file_name: Optional[str] = None,
    include_base64: bool = False,
) -> Dict[str, Any]:
    """Capture the desktop to a PNG and return metadata about the image.

    Parameters
    ----------
    monitor:
        ``"primary"`` (default), ``"secondary"`` or ``"all"`` (whole virtual
        desktop, i.e. every monitor side by side).
    index:
        0-based monitor index from :func:`list_monitors`; overrides ``monitor``.
    region:
        Optional ``[x, y, width, height]`` crop in absolute desktop pixels.
    scale:
        Resize factor in ``0.05 .. 4.0``. Use ``0.5`` to halve the payload sent
        to the vision model.
    max_width:
        Optional width cap in pixels; the image is downscaled further if wider
        than this. ``0`` disables the cap.
    out_dir:
        Directory for the PNG. Defaults to the user's TEMP directory.
    file_name:
        Explicit file name; defaults to a timestamped name.
    include_base64:
        Also return ``base64`` and ``dataUrl`` keys for direct upload.

    Returns
    -------
    dict
        ``ok``, ``path``, ``fileName``, ``mime``, ``format``, ``width``,
        ``height``, ``sourceWidth``, ``sourceHeight``, ``scale``, ``monitor``,
        ``monitorCount``, ``bytes``, ``capturedAt`` and optionally ``base64`` /
        ``dataUrl``.

    Raises
    ------
    ScreenshotError
        If the platform is unsupported, the arguments are invalid or the
        capture fails.
    """
    if os.name != "nt":
        raise ScreenshotError(
            "take_screenshot currently supports Windows only; "
            f"detected platform {sys.platform!r}."
        )

    bounds = _resolve_bounds(monitor=monitor, index=index, region=region)
    target_width, target_height, factor = _target_size(
        bounds["width"], bounds["height"], scale, max_width
    )

    bgra, width, height = _capture_bgra(
        bounds["left"], bounds["top"], bounds["width"], bounds["height"],
        target_width, target_height,
    )
    png = _encode_png(_bgra_to_rgb(bgra), width, height)

    directory = Path(out_dir).expanduser() if out_dir else Path(os.environ.get("TEMP") or ".")
    try:
        directory.mkdir(parents=True, exist_ok=True)
        directory = directory.resolve()
    except OSError as exc:
        raise ScreenshotError(f"cannot create output directory {directory}: {exc}") from exc

    if file_name:
        name = str(file_name)
        if not name.lower().endswith(".png"):
            name += ".png"
    else:
        now = _dt.datetime.now()
        name = f"{_FILE_PREFIX}{now:%Y%m%d-%H%M%S}-{now.microsecond // 1000:03d}.png"

    path = directory / name
    try:
        path.write_bytes(png)
    except OSError as exc:
        raise ScreenshotError(f"cannot write screenshot {path}: {exc}") from exc

    result: Dict[str, Any] = {
        "ok": True,
        "path": str(path),
        "fileName": path.name,
        "mime": PNG_MIME,
        "format": "png",
        "width": width,
        "height": height,
        "sourceWidth": bounds["width"],
        "sourceHeight": bounds["height"],
        "scale": round(factor, 4),
        "monitor": bounds["label"],
        "monitorCount": bounds["monitorCount"],
        "bytes": len(png),
        "capturedAt": _dt.datetime.now().astimezone().isoformat(timespec="milliseconds"),
    }
    if include_base64:
        result["base64"] = base64.b64encode(png).decode("ascii")
        result["dataUrl"] = f"data:{PNG_MIME};base64,{result['base64']}"
    return result


# ---------------------------------------------------------------------------
# Command line entry point: what the server half runs to take one
# ---------------------------------------------------------------------------
def _parse_region(text: Optional[str]) -> Optional[Sequence[int]]:
    if not text:
        return None
    parts = [part.strip() for part in str(text).replace(";", ",").split(",") if part.strip()]
    try:
        values = [int(part) for part in parts]
    except ValueError as exc:
        raise argparse.ArgumentTypeError("region must look like x,y,width,height") from exc
    if len(values) != 4:
        raise argparse.ArgumentTypeError("region must look like x,y,width,height")
    return values


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python py/screenshot.py",
        description="Capture the Windows desktop as a PNG for a vision model.",
    )
    parser.add_argument("--monitor", default="primary", choices=["primary", "secondary", "all"])
    parser.add_argument("--index", type=int, default=None, help="0-based monitor index")
    parser.add_argument("--region", type=_parse_region, default=None, help="x,y,width,height")
    parser.add_argument("--scale", type=float, default=1.0, help="resize factor, 0.05 - 4.0")
    parser.add_argument("--max-width", type=int, default=0, help="optional width cap in pixels")
    parser.add_argument("--out-dir", default=None, help="output directory (default: %%TEMP%%)")
    parser.add_argument("--file-name", default=None, help="output file name")
    parser.add_argument("--json", action="store_true", help="print metadata as JSON")
    parser.add_argument(
        "--data-url",
        action="store_true",
        help="print a base64 data URL instead of the path",
    )
    parser.add_argument(
        "--list-monitors",
        action="store_true",
        help="print the detected monitors as JSON and exit",
    )
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    """CLI wrapper; returns a process exit code."""
    parser = build_parser()
    args = parser.parse_args(argv)

    try:
        if args.list_monitors:
            print(json.dumps(list_monitors(), indent=2))
            return 0

        result = take_screenshot(
            monitor=args.monitor,
            index=args.index,
            region=args.region,
            scale=args.scale,
            max_width=args.max_width,
            out_dir=args.out_dir,
            file_name=args.file_name,
            include_base64=args.data_url,
        )
    except ScreenshotError as exc:
        print(f"take_screenshot: {exc}", file=sys.stderr)
        return 1

    if args.data_url:
        print(result["dataUrl"])
    elif args.json:
        print(json.dumps(result, ensure_ascii=False))
    else:
        print(result["path"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
