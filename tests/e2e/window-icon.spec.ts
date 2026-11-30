import { test, expect, _electron as electron } from '@playwright/test';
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
                    for (int y = 0; y < actual.Height; y++) {
                        for (int x = 0; x < actual.Width; x++) {
                            if (actual.GetPixel(x, y).ToArgb() != expected.GetPixel(x, y).ToArgb())
                                throw new InvalidOperationException("The window icon differs from the Fiction Writer ICO.");
                        }
                    }
                    CheckSilhouette(actual);
                }
            } finally {
                DestroyIcon(assetIcon);
            }
        }
    }

    public static void CheckSmallFrame(string iconPath, int size) {
        const uint IMAGE_ICON = 1, LR_LOADFROMFILE = 0x0010;
        var handle = LoadImage(IntPtr.Zero, iconPath, IMAGE_ICON, size, size, LR_LOADFROMFILE);
        if (handle == IntPtr.Zero)
            throw new InvalidOperationException("Windows could not load the small quill icon.");
        try {
            using (var icon = Icon.FromHandle(handle))
            using (var bitmap = icon.ToBitmap()) {
                if (bitmap.Width != size || bitmap.Height != size)
                    throw new InvalidOperationException("Windows loaded an unexpected icon size.");
                CheckSilhouette(bitmap);
            }
        } finally {
            DestroyIcon(handle);
        }
    }

    private static void CheckSilhouette(Bitmap icon) {
        int left = icon.Width, top = icon.Height, right = -1, bottom = -1, clear = 0;
        for (int y = 0; y < icon.Height; y++) {
            for (int x = 0; x < icon.Width; x++) {
                var alpha = icon.GetPixel(x, y).A;
                if (alpha == 0) clear++;
                if (alpha < 128) continue;
                left = Math.Min(left, x);
                right = Math.Max(right, x);
                top = Math.Min(top, y);
                bottom = Math.Max(bottom, y);
            }
        }
        // The diagonal quill should reach across most of the frame without a solid tile behind it.
        if (clear * 100 < icon.Width * icon.Height * 55 ||
            (right - left + 1) * 100 < icon.Width * 85 || (bottom - top + 1) * 100 < icon.Height * 85)
            throw new InvalidOperationException("Expected a large quill on a mostly transparent canvas.");
    }
}
'@
[WindowIconCheck]::Check([long]$env:FW_ICON_TEST_HWND, $env:FW_ICON_TEST_PATH)
[WindowIconCheck]::CheckSmallFrame($env:FW_ICON_TEST_PATH, 16)
[WindowIconCheck]::CheckSmallFrame($env:FW_ICON_TEST_PATH, 24)
`;

test('the Windows quill icon fills the frame without a background tile', async ({}, testInfo) => {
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

test('the header loads the corresponding quill icon when the theme changes', async ({}, testInfo) => {
  const app = await electron.launch({
    args: ['.'],
    env: { ...process.env, FW_E2E: '1', FW_TEST_ROOT: testInfo.outputPath('app') },
  });
  try {
    const page = await app.firstWindow();
    const brand = page.getByRole('button', { name: 'Fiction Writer', exact: true });
    const icon = brand.locator('img');
    const expectIcon = async (theme: 'light' | 'dark') => {
      await expect(icon).toHaveAttribute('src', new RegExp(`fiction-writer-brand-${theme}-.+[.]svg$`));
      await expect(icon).toHaveCSS('width', '24px');
      await expect(icon).toHaveCSS('height', '24px');
      await expect.poll(() => icon.evaluate((img) => img.naturalWidth)).toBe(24);
    };

    await expectIcon('light');
    await page.getByRole('button', { name: 'Settings', exact: true }).click();
    await page.getByRole('button', { name: 'Theme', exact: true }).click();
    const themes = page.getByRole('group', { name: 'Interface theme' });
    await themes.getByRole('button', { name: 'Dark', exact: true }).click();
    await expectIcon('dark');
    await themes.getByRole('button', { name: 'Light', exact: true }).click();
    await expectIcon('light');
  } finally {
    await app.close();
  }
});
