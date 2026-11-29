import { test, _electron as electron } from '@playwright/test';
import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { promisify } from 'node:util';

const runFile = promisify(execFile);

// Electron exposes an HWND but has no getter for a window's icon.
const checkWindowIcon = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Runtime.InteropServices;

public static class WindowIconCheck {
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr SendMessageTimeout(IntPtr window, uint message, IntPtr wParam,
        IntPtr lParam, uint flags, uint timeout, out IntPtr result);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr LoadImage(IntPtr module, string path, uint type, int width,
        int height, uint flags);

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr icon);

    public static void Check(long window, string iconPath) {
        const uint WM_GETICON = 0x007F, SMTO_ABORTIFHUNG = 2;
        const int ICON_BIG = 1;
        IntPtr windowIcon;
        var sent = SendMessageTimeout(new IntPtr(window), WM_GETICON, new IntPtr(ICON_BIG),
            IntPtr.Zero, SMTO_ABORTIFHUNG, 2000, out windowIcon);
        if (sent == IntPtr.Zero || windowIcon == IntPtr.Zero)
            throw new InvalidOperationException("The window has no custom Windows icon.");

        using (var actualIcon = Icon.FromHandle(windowIcon))
        using (var actual = actualIcon.ToBitmap()) {
            // Load Windows' rendering of the ICO at the window's current DPI.
            const uint IMAGE_ICON = 1, LR_LOADFROMFILE = 0x0010;
            var assetIcon = LoadImage(IntPtr.Zero, iconPath, IMAGE_ICON, actual.Width,
                actual.Height, LR_LOADFROMFILE);
            if (assetIcon == IntPtr.Zero)
                throw new InvalidOperationException("Windows could not load the Fiction Writer icon.");
            try {
                using (var expectedIcon = Icon.FromHandle(assetIcon))
                using (var expected = expectedIcon.ToBitmap()) {
                    int left = actual.Width, right = -1;
                    for (int y = 0; y < actual.Height; y++) {
                        for (int x = 0; x < actual.Width; x++) {
                            var pixel = actual.GetPixel(x, y);
                            if (pixel.ToArgb() != expected.GetPixel(x, y).ToArgb())
                                throw new InvalidOperationException("The window icon differs from the Fiction Writer ICO.");
                            if (pixel.A >= 128) {
                                left = Math.Min(left, x);
                                right = Math.Max(right, x);
                            }
                        }
                    }
                    int visibleWidth = Math.Max(0, right - left + 1);
                    if (visibleWidth * 100 < actual.Width * 95)
                        throw new InvalidOperationException(String.Format(
                            "The window icon spans {0} of {1} pixels. Expected at least 95% of the frame width.",
                            visibleWidth, actual.Width));
                }
            } finally {
                DestroyIcon(assetIcon);
            }
        }
    }
}
'@
[WindowIconCheck]::Check([long]$env:FW_ICON_TEST_HWND, $env:FW_ICON_TEST_PATH)
`;

test('the Fiction Writer icon fills the Windows icon frame', async ({}, testInfo) => {
  test.skip(process.platform !== 'win32', 'Checks the native Windows window icon');

  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: testInfo.outputPath('app') },
  });
  try {
    await app.firstWindow();
    const hwnd = await app.evaluate(({ BrowserWindow }) => {
      const handle = BrowserWindow.getAllWindows()[0].getNativeWindowHandle();
      return handle.length === 8
        ? handle.readBigUInt64LE().toString()
        : handle.readUInt32LE().toString();
    });
    const command = Buffer.from(checkWindowIcon, 'utf16le').toString('base64');
    await runFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', command], {
      env: {
        ...process.env,
        FW_ICON_TEST_HWND: hwnd,
        FW_ICON_TEST_PATH: resolve('electron/assets/fiction-writer.ico'),
      },
      timeout: 10_000,
      windowsHide: true,
    });
  } finally {
    await app.close();
  }
});
