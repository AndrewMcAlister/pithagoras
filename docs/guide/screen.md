# The screen

A chat's agent works inside a folder: [Files](/guide/files), [Git](/guide/git)
and the terminal are all of it. The screen is the one thing outside that folder
it can look at — the desktop of the machine the portal runs on, as it is at the
moment of the call. A window that drew something of its own, a dialog waiting for
an answer, a page with no file behind it: what the agent cannot read any other
way, it reads off the screen.

It is an extension, `pithagoras-screen`, in the repository's `extensions/screen`.
A portal offers it in Settings → Extensions → Discover like the rest that come
with Pithagoras; once installed it is listed under **Installed** and can be
switched off or removed there. Without it the agent has no `take_screenshot`.

## What it needs

| | |
| --- | --- |
| The machine | Windows. The picture is the desktop of the machine the portal runs on, taken with the Win32 GDI calls, so a portal in a container on another host has no screen of its own to show. |
| Python | 3.9 or newer on the portal's PATH, with nothing installed into it: the engine is the standard library's `ctypes` and `zlib`. |

`PITHAGORAS_PYTHON` names the interpreter to use when `python` on the PATH is not
the one wanted — a virtual environment, or the launcher under another name. It is
a command line, so `py -3.12` and a full path both go in as they are written:

```
PITHAGORAS_PYTHON=py -3.12
```

Why it is Python's calls and not someone else's: reading the screen is GDI's, and
plain JavaScript cannot reach it without a native addon built where the package is
installed. The usual PowerShell one-liner — `CopyFromScreen` into a `Bitmap.Save` —
is refused by Microsoft Defender as `HackTool:PowerShell/EmpireGetScreenShot.C`
before its first line runs. `py/screenshot.py` makes the same calls through
`ctypes`, writes the PNG itself, and needs no package, no build and no signature.

## The tool

`take_screenshot` is in every chat while the extension is on, and in Settings →
Tools under the package's own group, where it can be switched off for a chat like
any other tool. It is called with nothing to say the commonest thing: the primary
display, every pixel of it, the picture with the call.

| Parameter | What it does |
| --- | --- |
| `monitor` | `primary` (the default), `secondary` (the first secondary display), or `all` — every monitor side by side as one wide picture. |
| `monitor_index` | An exact display by its 0-based index, instead of `monitor`. |
| `region` | A part of the desktop rather than a whole display, in absolute desktop pixels: `[x, y, width, height]`. For reading one area closely. |
| `scale` | What the picture's size is multiplied by, from `0.05` to `4`. `0.5` halves it, sending a quarter of the pixels. |
| `max_width` | The widest the picture may be, in pixels; a wider capture is scaled down to it. `0` keeps it as it is. |
| `include_image` | Whether the picture comes back with the call for the model to look at (the default), or only the file is made. |

## What comes back

Two things at once, from one capture:

- **The picture in the chat.** It is saved in the chat's folder under
  `screenshots/`, and named in the call's result, so it is drawn under the call's
  card as any picture a tool gives is: it opens in the viewer, steps with the
  rest of the chat's pictures, and goes with the chat when the chat is exported.
- **The picture in front of the model.** It goes with the tool's result as a
  picture, so a model that takes pictures reads it and answers from it. On a
  provider whose tool results carry no pictures, pi hands it on in a message of
  its own, and it is read there. A model that cannot see pictures still gets the
  line saying what was captured, and where it is.

What it is not: the screen is not the program's output, and not a file. An agent
that needs what a command printed runs the command; one that needs what a file
holds reads the file. The screen is for what neither has.

## Cost, and what it leaves

What a capture costs is its picture. A 2560×1440 desktop of text and flat panels
came to about 320 KB as a PNG — well under half a megabyte of base64 carried with
the call — and a screen of photographs or gradients can be several megabytes.
`scale: 0.5` makes it a quarter of the pixels, and `region` cuts it to the part
being read: worth it when the whole screen is not what is wanted, and both are
the agent's to choose.

Each capture is a file of the chat's, and goes when the chat does. They can be
walked through, and tidied, in [Files](/guide/files), and one the agent should
keep belongs somewhere in its folder that is not `screenshots/`.

## When it cannot

- **`take_screenshot needs Python 3.9 or newer…`** — Python is not on the PATH of
  the process the portal runs in, or is older than 3.9. Set `PITHAGORAS_PYTHON`, or
  install Python and restart the portal.
- **`…and that machine is running Windows: this one is linux`** — the portal runs
  where there is no desktop to read, as in the image. The tool is not for that
  deployment.
- **An empty or black picture** — a session that is locked, or a desktop that is
  on the secure desktop (a UAC prompt), is not readable by the process. The
  capture succeeds and the picture is what the API gives.
