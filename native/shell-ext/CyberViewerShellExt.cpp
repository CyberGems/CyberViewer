// CyberViewerShellExt — Explorer context-menu handler with an image preview.
//
// Loaded in-process by explorer.exe. Adds one owner-drawn item to the classic
// shortcut menu of an image file: a thumbnail of the file plus a label. Clicking
// it launches CyberViewer.exe with the file path.
//
// Design notes:
// - Registered per image extension under SystemFileAssociations, not under "*",
//   so the DLL is only loaded for files it can actually preview.
// - The preview comes from IShellItemImageFactory first (reuses whatever codecs
//   Explorer already has, including installed WebP/AVIF extensions), then falls
//   back to a direct WIC decode.
// - The app executable is resolved relative to this DLL, so the portable build
//   and the installed build both work without extra registry state.
// - Nothing here may throw across a COM boundary: a crash takes Explorer down.

#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <shlwapi.h>
#include <wincodec.h>
#include <algorithm>
#include <string>

// NOMINMAX is defined for the shell headers, so min/max come from <algorithm>.
using std::max;
using std::min;

// {7F3C9A21-5D84-4E6B-9A17-C2D8E4F60123}
static const GUID CLSID_CyberViewerShellExt =
    { 0x7F3C9A21, 0x5D84, 0x4E6B, { 0x9A, 0x17, 0xC2, 0xD8, 0xE4, 0xF6, 0x01, 0x23 } };

static const wchar_t* kHandlerName = L"CyberViewer";
static const wchar_t* kAppExeName = L"CyberViewer.exe";

// Preview size in device-independent pixels (96 DPI reference). The width is
// the target, widened to match a longer menu entry up to kThumbMaxW; the height
// follows the image's aspect ratio, capped at the height a typical wide image
// already uses, so a square or tall image never makes the item taller than a
// panoramic one. The label sits above the thumbnail, so the thumbnail gets the
// full width.
static const int kThumbW = 320;
static const int kThumbMaxW = 480;
static const int kThumbMaxH = 120;
static const int kPad = 8;
static const int kIconSize = 16;
static const int kIconGap = 6;   // between the icon and the label text
static const int kTextGap = 6;   // between the label row and the thumbnail

static HINSTANCE g_hInst = nullptr;
static LONG g_dllRefs = 0;

// ── Small helpers ──────────────────────────────────────────────────────────

static std::wstring GetModuleDirectory()
{
    wchar_t buf[MAX_PATH] = { 0 };
    GetModuleFileNameW(g_hInst, buf, MAX_PATH);
    std::wstring dir(buf);
    size_t slash = dir.find_last_of(L"\\/");
    if (slash != std::wstring::npos) dir.resize(slash);
    return dir;
}

static std::wstring GetAppExePath()
{
    // 1. Beside the DLL: covers a development build registered by hand.
    std::wstring dir = GetModuleDirectory();
    if (!dir.empty())
    {
        std::wstring sibling = dir + L"\\" + kAppExeName;
        if (PathFileExistsW(sibling.c_str())) return sibling;

        // The installed layout puts the DLL in resources\ and the executable one
        // level up. extraResources lands there, not beside the .exe, so this is
        // the normal case for a real install.
        std::wstring parent = dir;
        size_t slash = parent.find_last_of(L"\\/");
        if (slash != std::wstring::npos)
        {
            parent.resize(slash);
            std::wstring upOne = parent + L"\\" + kAppExeName;
            if (PathFileExistsW(upOne.c_str())) return upOne;
        }
    }

    // 2. The open command the installer wrote for an image ProgID. This is the
    //    authoritative answer when the DLL lives somewhere else, which is the
    //    case for a development build registered by hand.
    static const wchar_t* kCommandKeys[] = {
        L"Software\\Classes\\CyberViewer.jpg\\shell\\open\\command",
        L"Software\\Classes\\CyberViewer.png\\shell\\open\\command",
    };
    for (const wchar_t* sub : kCommandKeys)
    {
        for (HKEY root : { HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE })
        {
            HKEY key = nullptr;
            if (RegOpenKeyExW(root, sub, 0, KEY_READ, &key) != ERROR_SUCCESS) continue;
            wchar_t buf[MAX_PATH * 2] = { 0 };
            DWORD size = sizeof(buf);
            DWORD type = 0;
            LONG rc = RegQueryValueExW(key, nullptr, nullptr, &type, (BYTE*)buf, &size);
            RegCloseKey(key);
            if (rc != ERROR_SUCCESS || type != REG_SZ) continue;

            // The value is: "C:\path\CyberViewer.exe" "%1"
            std::wstring cmd(buf);
            size_t first = cmd.find(L'"');
            if (first == std::wstring::npos) continue;
            size_t second = cmd.find(L'"', first + 1);
            if (second == std::wstring::npos) continue;
            std::wstring exe = cmd.substr(first + 1, second - first - 1);
            if (PathFileExistsW(exe.c_str())) return exe;
        }
    }

    // 3. App Paths, in case a future installer registers there instead.
    for (HKEY root : { HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE })
    {
        HKEY key = nullptr;
        if (RegOpenKeyExW(root, L"Software\\Microsoft\\Windows\\CurrentVersion\\App Paths\\CyberViewer.exe",
                          0, KEY_READ, &key) != ERROR_SUCCESS) continue;
        wchar_t buf[MAX_PATH] = { 0 };
        DWORD size = sizeof(buf);
        DWORD type = 0;
        LONG rc = RegQueryValueExW(key, nullptr, nullptr, &type, (BYTE*)buf, &size);
        RegCloseKey(key);
        if (rc == ERROR_SUCCESS && type == REG_SZ && PathFileExistsW(buf)) return buf;
    }

    // 4. The install locations electron-builder uses, per-user and per-machine.
    //    Checked last because a stale copy there must not win over the
    //    registry, but checked at all because a manual registration (a
    //    development build) has no registry entry to read.
    struct Location { const wchar_t* envVar; const wchar_t* suffix; };
    static const Location kLocations[] = {
        { L"LOCALAPPDATA", L"\\Programs\\CyberViewer\\CyberViewer.exe" },
        { L"ProgramFiles", L"\\CyberViewer\\CyberViewer.exe" },
        { L"ProgramFiles(x86)", L"\\CyberViewer\\CyberViewer.exe" },
    };
    for (const Location& loc : kLocations)
    {
        wchar_t base[MAX_PATH] = { 0 };
        if (!GetEnvironmentVariableW(loc.envVar, base, MAX_PATH)) continue;
        std::wstring candidate = std::wstring(base) + loc.suffix;
        if (PathFileExistsW(candidate.c_str())) return candidate;
    }

    return std::wstring();
}

// The label follows the app's own language setting, not the Windows UI language.
// That is deliberate: the app already writes its localized verb
// ("Ver con CyberViewer") into the registry, and this item sits in the same
// menu. Two entries in two languages read as a bug.
//
// The app publishes the resolved language in HKCU\Software\CyberViewer\ContextMenu
// (value "Lang"), re-registering whenever the setting changes. Reading it keeps
// the two entries in agreement. If the value is missing (the app never ran, or a
// development build), fall back to the Windows UI language so the item still
// reads correctly.
static std::wstring ReadAppLanguage()
{
    HKEY key = nullptr;
    if (RegOpenKeyExW(HKEY_CURRENT_USER, L"Software\\CyberViewer\\ContextMenu",
                      0, KEY_READ, &key) != ERROR_SUCCESS)
        return std::wstring();

    wchar_t buf[32] = { 0 };
    DWORD size = sizeof(buf);
    DWORD type = 0;
    LONG rc = RegQueryValueExW(key, L"Lang", nullptr, &type, (BYTE*)buf, &size);
    RegCloseKey(key);
    if (rc != ERROR_SUCCESS || type != REG_SZ) return std::wstring();
    return std::wstring(buf);
}

// Label text per shipped language. These are the same strings the app writes
// for its own verb, so both menu entries always match.
static const wchar_t* LabelForLanguage(const std::wstring& code)
{
    if (code == L"es") return L"Abrir con CyberViewer";
    if (code == L"de") return L"Mit CyberViewer öffnen";
    if (code == L"fr") return L"Ouvrir avec CyberViewer";
    if (code == L"it") return L"Apri con CyberViewer";
    if (code == L"pt") return L"Abrir com o CyberViewer";
    if (code == L"en") return L"Open with CyberViewer";
    return nullptr; // unknown: caller falls back to the system language
}

static const wchar_t* MenuLabel()
{
    const wchar_t* fromApp = LabelForLanguage(ReadAppLanguage());
    if (fromApp) return fromApp;

    // No app setting to follow: use the Windows UI language.
    switch (PRIMARYLANGID(GetUserDefaultUILanguage()))
    {
    case LANG_SPANISH:    return L"Abrir con CyberViewer";
    case LANG_GERMAN:     return L"Mit CyberViewer öffnen";
    case LANG_FRENCH:     return L"Ouvrir avec CyberViewer";
    case LANG_ITALIAN:    return L"Apri con CyberViewer";
    case LANG_PORTUGUESE: return L"Abrir com o CyberViewer";
    default:              return L"Open with CyberViewer";
    }
}

// ── Thumbnail acquisition ──────────────────────────────────────────────────

// Ask the shell for the file's thumbnail. Fast and cached, and it covers every
// format Explorer itself can render.
static HBITMAP ThumbnailFromShell(const std::wstring& path, int cx, int cy)
{
    HBITMAP result = nullptr;
    IShellItem* psi = nullptr;
    if (FAILED(SHCreateItemFromParsingName(path.c_str(), nullptr, IID_PPV_ARGS(&psi))) || !psi)
        return nullptr;

    IShellItemImageFactory* factory = nullptr;
    if (SUCCEEDED(psi->QueryInterface(IID_PPV_ARGS(&factory))) && factory)
    {
        SIZE size = { cx, cy };
        // BIGGERSIZEOK lets the shell hand back a larger cached bitmap that we
        // downscale ourselves, which looks better than an upscaled small one.
        factory->GetImage(size, SIIGBF_BIGGERSIZEOK, &result);
        factory->Release();
    }
    psi->Release();
    return result;
}

// Direct decode for formats the shell will not thumbnail. Returns a 32bpp
// top-down DIB section so drawing is a single StretchBlt.
static HBITMAP ThumbnailFromWic(const std::wstring& path, int cx, int cy)
{
    HBITMAP result = nullptr;
    IWICImagingFactory* factory = nullptr;
    if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                                IID_PPV_ARGS(&factory))) || !factory)
        return nullptr;

    IWICBitmapDecoder* decoder = nullptr;
    if (SUCCEEDED(factory->CreateDecoderFromFilename(path.c_str(), nullptr, GENERIC_READ,
                                                     WICDecodeMetadataCacheOnDemand, &decoder)) && decoder)
    {
        IWICBitmapFrameDecode* frame = nullptr;
        if (SUCCEEDED(decoder->GetFrame(0, &frame)) && frame)
        {
            // Fit inside the box while preserving aspect ratio.
            UINT srcW = 0, srcH = 0;
            if (SUCCEEDED(frame->GetSize(&srcW, &srcH)) && srcW && srcH)
            {
                double scale = min((double)cx / srcW, (double)cy / srcH);
                UINT dstW = (UINT)max(1.0, srcW * scale);
                UINT dstH = (UINT)max(1.0, srcH * scale);

                IWICBitmapScaler* scaler = nullptr;
                if (SUCCEEDED(factory->CreateBitmapScaler(&scaler)) && scaler &&
                    SUCCEEDED(scaler->Initialize(frame, dstW, dstH, WICBitmapInterpolationModeFant)))
                {
                    IWICFormatConverter* converter = nullptr;
                    if (SUCCEEDED(factory->CreateFormatConverter(&converter)) && converter &&
                        SUCCEEDED(converter->Initialize(scaler, GUID_WICPixelFormat32bppPBGRA,
                                                        WICBitmapDitherTypeNone, nullptr, 0.0,
                                                        WICBitmapPaletteTypeCustom)))
                    {
                        BITMAPINFO bmi = { 0 };
                        bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
                        bmi.bmiHeader.biWidth = (LONG)dstW;
                        bmi.bmiHeader.biHeight = -(LONG)dstH; // top-down
                        bmi.bmiHeader.biPlanes = 1;
                        bmi.bmiHeader.biBitCount = 32;
                        bmi.bmiHeader.biCompression = BI_RGB;

                        void* bits = nullptr;
                        HDC screen = GetDC(nullptr);
                        HBITMAP dib = CreateDIBSection(screen, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
                        if (screen) ReleaseDC(nullptr, screen);

                        if (dib && bits)
                        {
                            UINT stride = dstW * 4;
                            UINT bufSize = stride * dstH;
                            if (SUCCEEDED(converter->CopyPixels(nullptr, stride, bufSize, (BYTE*)bits)))
                                result = dib;
                            else
                                DeleteObject(dib);
                        }
                        else if (dib)
                        {
                            DeleteObject(dib);
                        }
                    }
                    if (converter) converter->Release();
                }
                if (scaler) scaler->Release();
            }
            frame->Release();
        }
        decoder->Release();
    }
    factory->Release();
    return result;
}

static HBITMAP LoadPreview(const std::wstring& path, int cx, int cy)
{
    HBITMAP bmp = ThumbnailFromShell(path, cx, cy);
    if (!bmp) bmp = ThumbnailFromWic(path, cx, cy);
    return bmp;
}

// Size the thumbnail is actually drawn at: full preview width for a wide image,
// height capped for a tall one, and never upscaled past its own resolution.
// The menu item is measured from this, so no space is reserved for letterboxing.
static void ThumbDisplaySize(HBITMAP bmp, int boxW, int maxH, int& outW, int& outH)
{
    outW = 0;
    outH = 0;
    BITMAP bm = { 0 };
    if (!bmp || !GetObjectW(bmp, sizeof(bm), &bm) || bm.bmWidth <= 0 || bm.bmHeight <= 0)
        return;

    double s = min((double)boxW / bm.bmWidth, (double)maxH / bm.bmHeight);
    s = min(s, 1.0);
    outW = (int)max(1.0, bm.bmWidth * s);
    outH = (int)max(1.0, bm.bmHeight * s);
}

// The app's own icon, taken from the executable so the menu item always matches
// the installed build. Falls back to the DLL's icon, which is the app icon too.
static HICON LoadAppIcon(int size)
{
    std::wstring exe = GetAppExePath();
    if (!exe.empty())
    {
        HICON icon = nullptr;
        if (ExtractIconExW(exe.c_str(), 0, nullptr, &icon, 1) > 0 && icon) return icon;
    }

    // LoadImage on the DLL picks the best-matching size from its resources.
    HICON fallback = (HICON)LoadImageW(g_hInst, MAKEINTRESOURCEW(1), IMAGE_ICON,
                                       size, size, LR_DEFAULTCOLOR);
    if (!fallback)
    {
        fallback = (HICON)LoadImageW(g_hInst, IDI_APPLICATION, IMAGE_ICON,
                                     size, size, LR_SHARED);
    }
    return fallback;
}

// ── Owner-draw payload ─────────────────────────────────────────────────────
//
// The pointer handed to InsertMenu as dwItemData must stay alive for as long as
// the menu is open, so it lives on the handler instance.

struct MenuItemData
{
    HBITMAP thumb;
    HICON icon;
    std::wstring label;
};

// ── The handler ────────────────────────────────────────────────────────────

class CShellExt : public IShellExtInit, public IContextMenu3
{
public:
    CShellExt() : m_refs(1), m_cmdFirst(0), m_itemAdded(false)
    {
        InterlockedIncrement(&g_dllRefs);
        m_item.thumb = nullptr;
    }

    // IUnknown
    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override
    {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;
        // Each interface must return its own subobject pointer: this class
        // inherits from two unrelated COM interfaces, so casting everything to
        // IContextMenu3* would hand callers a vtable for the wrong interface.
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, IID_IContextMenu3))
            *ppv = static_cast<IContextMenu3*>(this);
        else if (IsEqualIID(riid, IID_IShellExtInit))
            *ppv = static_cast<IShellExtInit*>(this);
        else if (IsEqualIID(riid, IID_IContextMenu))
            *ppv = static_cast<IContextMenu*>(this);
        else if (IsEqualIID(riid, IID_IContextMenu2))
            *ppv = static_cast<IContextMenu2*>(this);
        else
            return E_NOINTERFACE;

        AddRef();
        return S_OK;
    }

    STDMETHODIMP_(ULONG) AddRef() override { return (ULONG)InterlockedIncrement(&m_refs); }

    STDMETHODIMP_(ULONG) Release() override
    {
        LONG refs = InterlockedDecrement(&m_refs);
        if (refs == 0)
        {
            FreeItem();
            InterlockedDecrement(&g_dllRefs);
            delete this;
        }
        return (ULONG)refs;
    }

    // IShellExtInit
    STDMETHODIMP Initialize(PCIDLIST_ABSOLUTE, IDataObject* pdtobj, HKEY) override
    {
        if (!pdtobj) return E_INVALIDARG;

        FORMATETC fmt = { CF_HDROP, nullptr, DVASPECT_CONTENT, -1, TYMED_HGLOBAL };
        STGMEDIUM stg = { 0 };
        if (FAILED(pdtobj->GetData(&fmt, &stg))) return E_FAIL;

        HRESULT hr = E_FAIL;
        HDROP hdrop = (HDROP)GlobalLock(stg.hGlobal);
        if (hdrop)
        {
            // One file only: a multi-selection preview would be ambiguous.
            UINT count = DragQueryFileW(hdrop, 0xFFFFFFFF, nullptr, 0);
            wchar_t path[MAX_PATH] = { 0 };
            if (count == 1 && DragQueryFileW(hdrop, 0, path, MAX_PATH))
            {
                m_path = path;
                hr = S_OK;
            }
            GlobalUnlock(stg.hGlobal);
        }
        ReleaseStgMedium(&stg);
        return hr;
    }

    // IContextMenu
    STDMETHODIMP QueryContextMenu(HMENU hmenu, UINT indexMenu, UINT idCmdFirst,
                                  UINT idCmdLast, UINT uFlags) override
    {
        // Never draw into the extended (Shift+right-click) or drag menus.
        if (uFlags & (CMF_EXTENDEDVERBS | CMF_DEFAULTONLY)) return MAKE_HRESULT(SEVERITY_SUCCESS, 0, 0);

        if (m_path.empty() || !PathFileExistsW(m_path.c_str()))
            return MAKE_HRESULT(SEVERITY_SUCCESS, 0, 0);

        m_cmdFirst = idCmdFirst;
        if (idCmdFirst >= idCmdLast) return MAKE_HRESULT(SEVERITY_SUCCESS, 0, 0);

        // The preview is loaded on the first WM_MEASUREITEM, not here: only then
        // is the whole menu known, so the thumbnail can be sized to it. Measure
        // always precedes draw, so the item is never painted empty.
        int dpi = 96;
        HDC screen = GetDC(nullptr);
        if (screen) { dpi = GetDeviceCaps(screen, LOGPIXELSX); ReleaseDC(nullptr, screen); }
        double scale = dpi > 0 ? dpi / 96.0 : 1.0;

        m_hmenu = hmenu;
        m_boxW = (int)(kThumbW * scale);
        m_maxW = (int)(kThumbMaxW * scale);
        m_maxH = (int)(kThumbMaxH * scale);
        m_pad = (int)(kPad * scale);
        m_iconSize = (int)(kIconSize * scale);
        m_iconGap = (int)(kIconGap * scale);
        m_textGap = (int)(kTextGap * scale);

        m_item.icon = LoadAppIcon(m_iconSize);
        m_item.label = MenuLabel();

        MENUITEMINFOW mii = { 0 };
        mii.cbSize = sizeof(mii);
        mii.fMask = MIIM_FTYPE | MIIM_ID | MIIM_DATA | MIIM_STATE;
        mii.fType = MFT_OWNERDRAW;
        mii.fState = MFS_ENABLED;
        mii.wID = idCmdFirst;
        mii.dwItemData = (ULONG_PTR)&m_item;

        if (!InsertMenuItemW(hmenu, indexMenu, TRUE, &mii))
            return MAKE_HRESULT(SEVERITY_SUCCESS, 0, 0);

        m_itemAdded = true;
        return MAKE_HRESULT(SEVERITY_SUCCESS, 0, 1);
    }

    STDMETHODIMP InvokeCommand(LPCMINVOKECOMMANDINFO pici) override
    {
        if (!pici) return E_INVALIDARG;

        // Only our single item exists on this handler.
        bool ours = false;
        if (HIWORD(pici->lpVerb) == 0)
            ours = (LOWORD(pici->lpVerb) == 0);
        else if (pici->lpVerb)
            ours = (lstrcmpiA(pici->lpVerb, "open") == 0);

        if (!ours) return E_INVALIDARG;

        std::wstring exe = GetAppExePath();
        if (exe.empty() || !PathFileExistsW(exe.c_str()))
        {
            // Do not fail silently: the user clicked and nothing happened, which
            // reads as a broken app. Say what is wrong instead.
            MessageBoxW(nullptr,
                        L"CyberViewer could not be found.\n\n"
                        L"Reinstall CyberViewer, or run it once so it registers "
                        L"its install location.",
                        L"CyberViewer", MB_OK | MB_ICONWARNING);
            return E_FAIL;
        }

        std::wstring args = L"\"" + m_path + L"\"";
        HINSTANCE rc = ShellExecuteW(nullptr, L"open", exe.c_str(), args.c_str(),
                                     GetModuleDirectory().c_str(), SW_SHOWNORMAL);
        if ((INT_PTR)rc <= 32)
        {
            MessageBoxW(nullptr,
                        L"CyberViewer could not open this file.",
                        L"CyberViewer", MB_OK | MB_ICONWARNING);
            return E_FAIL;
        }
        return S_OK;
    }

    STDMETHODIMP GetCommandString(UINT_PTR, UINT uFlags, UINT*, LPSTR pszName, UINT cchMax) override
    {
        if (!pszName || !cchMax) return E_INVALIDARG;
        if (uFlags & GCS_VERBW)
        {
            WideCharToMultiByte(CP_ACP, 0, L"open", -1, pszName, cchMax, nullptr, nullptr);
            return S_OK;
        }
        if (uFlags & GCS_HELPTEXTW)
        {
            WideCharToMultiByte(CP_ACP, 0, m_item.label.c_str(), -1, pszName, cchMax, nullptr, nullptr);
            return S_OK;
        }
        return E_NOTIMPL;
    }

    // IContextMenu2 / IContextMenu3 — Explorer routes owner-draw messages here.
    STDMETHODIMP HandleMenuMsg(UINT uMsg, WPARAM wParam, LPARAM lParam) override
    {
        LRESULT unused = 0;
        return HandleMenuMsg2(uMsg, wParam, lParam, &unused);
    }

    STDMETHODIMP HandleMenuMsg2(UINT uMsg, WPARAM wParam, LPARAM lParam, LRESULT* plResult) override
    {
        if (plResult) *plResult = FALSE;
        if (!m_itemAdded) return S_OK;

        switch (uMsg)
        {
        case WM_MEASUREITEM:
        {
            MEASUREITEMSTRUCT* mis = (MEASUREITEMSTRUCT*)lParam;
            if (!mis || mis->itemData != (ULONG_PTR)&m_item) break;

            int textW = 0, textH = 0;
            HDC dc = GetDC(nullptr);
            if (dc)
            {
                HGDIOBJ old = SelectObject(dc, GetMenuFont());
                SIZE sz = { 0, 0 };
                GetTextExtentPoint32W(dc, m_item.label.c_str(), (int)m_item.label.size(), &sz);
                textW = sz.cx;
                textH = sz.cy;
                SelectObject(dc, old);
                ReleaseDC(nullptr, dc);
            }

            // Layout: a label row (icon + text) on top, the thumbnail below it.
            // The thumbnail gets the full width, which is the point of the
            // vertical arrangement: a wide image is far more readable than one
            // squeezed beside a column of text. Its height follows the image
            // aspect, so a wide image does not leave an empty band below it.
            m_boxW = max(m_boxW, PreviewTargetWidth());
            EnsurePreview();

            int thumbW = 0, thumbH = 0;
            ThumbDisplaySize(m_item.thumb, m_boxW, m_maxH, thumbW, thumbH);

            int labelRowW = m_iconSize + m_iconGap + textW;
            int labelRowH = max(m_iconSize, textH);
            int contentW = max(thumbW, labelRowW);

            mis->itemWidth = contentW + m_pad * 2;
            mis->itemHeight = m_pad + labelRowH + (thumbH ? m_textGap + thumbH : 0) + m_pad;
            if (plResult) *plResult = TRUE;
            return S_OK;
        }

        case WM_DRAWITEM:
        {
            DRAWITEMSTRUCT* dis = (DRAWITEMSTRUCT*)lParam;
            if (!dis || dis->itemData != (ULONG_PTR)&m_item) break;
            DrawItem(dis);
            if (plResult) *plResult = TRUE;
            return S_OK;
        }

        default:
            break;
        }
        return S_OK;
    }

private:
    ~CShellExt() { FreeItem(); }

    void FreeItem()
    {
        if (m_item.thumb) { DeleteObject(m_item.thumb); m_item.thumb = nullptr; }
        if (m_item.icon) { DestroyIcon(m_item.icon); m_item.icon = nullptr; }
        m_item.label.clear();
        m_loadedW = 0;
    }

    // Width the preview should use: the default, widened to the longest text
    // in the menu so the thumbnail does not look lost inside a wide menu.
    // The menu is complete when WM_MEASUREITEM arrives, which is why this is
    // read here and not in QueryContextMenu.
    int PreviewTargetWidth() const
    {
        int widest = 0;
        HDC dc = GetDC(nullptr);
        if (dc && m_hmenu)
        {
            HGDIOBJ old = SelectObject(dc, GetMenuFont());
            int count = GetMenuItemCount(m_hmenu);
            for (int i = 0; i < count; i++)
            {
                wchar_t text[256] = { 0 };
                int len = GetMenuStringW(m_hmenu, i, text, ARRAYSIZE(text), MF_BYPOSITION);
                if (len <= 0) continue;
                SIZE sz = { 0 };
                if (GetTextExtentPoint32W(dc, text, len, &sz))
                    widest = max(widest, (int)sz.cx);
            }
            SelectObject(dc, old);
            ReleaseDC(nullptr, dc);
        }
        return min(max(m_boxW, widest), m_maxW);
    }

    // Load the thumbnail once, at the current target width. A later measure can
    // ask for a wider preview, so the loaded width is tracked and the bitmap is
    // replaced only when it was requested smaller.
    void EnsurePreview()
    {
        if (m_path.empty() || (m_item.thumb && m_loadedW >= m_boxW)) return;

        HBITMAP fresh = LoadPreview(m_path, m_boxW, m_maxH);
        if (!fresh) return;
        if (m_item.thumb) DeleteObject(m_item.thumb);
        m_item.thumb = fresh;
        m_loadedW = m_boxW;
    }

    static HFONT GetMenuFont()
    {
        NONCLIENTMETRICSW ncm = { 0 };
        ncm.cbSize = sizeof(ncm);
        if (SystemParametersInfoW(SPI_GETNONCLIENTMETRICS, sizeof(ncm), &ncm, 0))
        {
            static HFONT cached = nullptr;
            if (!cached) cached = CreateFontIndirectW(&ncm.lfMenuFont);
            if (cached) return cached;
        }
        return (HFONT)GetStockObject(DEFAULT_GUI_FONT);
    }

    void DrawItem(DRAWITEMSTRUCT* dis)
    {
        HDC dc = dis->hDC;
        RECT rc = dis->rcItem;
        bool selected = (dis->itemState & ODS_SELECTED) != 0;

        // Background first, so the item matches the surrounding menu in every
        // theme (light, dark, high contrast) without hardcoded colors.
        HBRUSH bg = CreateSolidBrush(GetSysColor(selected ? COLOR_HIGHLIGHT : COLOR_MENU));
        FillRect(dc, &rc, bg);
        DeleteObject(bg);

        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, GetSysColor(selected ? COLOR_HIGHLIGHTTEXT : COLOR_MENUTEXT));

        // Measure the label row so the icon and text line up with the thumbnail
        // and the whole block stays horizontally centered.
        HGDIOBJ oldFont = SelectObject(dc, GetMenuFont());
        SIZE textSz = { 0, 0 };
        GetTextExtentPoint32W(dc, m_item.label.c_str(), (int)m_item.label.size(), &textSz);

        int labelRowW = m_iconSize + m_iconGap + textSz.cx;
        int labelRowH = max(m_iconSize, (int)textSz.cy);
        EnsurePreview();
        int thumbW = 0, thumbH = 0;
        ThumbDisplaySize(m_item.thumb, m_boxW, m_maxH, thumbW, thumbH);
        int contentW = max(thumbW, labelRowW);

        int contentX = rc.left + (rc.right - rc.left - contentW) / 2;
        int labelY = rc.top + m_pad;
        int thumbY = labelY + labelRowH + m_textGap;

        // Label row: app icon, then the text, both vertically centered.
        if (m_item.icon)
        {
            int iconY = labelY + (labelRowH - m_iconSize) / 2;
            DrawIconEx(dc, contentX, iconY, m_item.icon, m_iconSize, m_iconSize,
                       0, nullptr, DI_NORMAL);
        }

        RECT textRc = { contentX + m_iconSize + m_iconGap, labelY,
                        contentX + contentW, labelY + labelRowH };
        DrawTextW(dc, m_item.label.c_str(), (int)m_item.label.size(), &textRc,
                  DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_END_ELLIPSIS | DT_NOPREFIX);
        SelectObject(dc, oldFont);

        // Thumbnail below the label, at the size the item was measured for.
        if (m_item.thumb && thumbW && thumbH)
        {
            BITMAP bm = { 0 };
            if (GetObjectW(m_item.thumb, sizeof(bm), &bm) && bm.bmWidth && bm.bmHeight)
            {
                int dx = contentX + (contentW - thumbW) / 2;
                int dy = thumbY;

                HDC mem = CreateCompatibleDC(dc);
                if (mem)
                {
                    HGDIOBJ old = SelectObject(mem, m_item.thumb);
                    SetStretchBltMode(dc, HALFTONE);
                    SetBrushOrgEx(dc, 0, 0, nullptr);
                    StretchBlt(dc, dx, dy, thumbW, thumbH, mem, 0, 0, bm.bmWidth, bm.bmHeight, SRCCOPY);
                    SelectObject(mem, old);
                    DeleteDC(mem);
                }
            }
        }

        // Focus rectangle, drawn only when the item actually has focus.
        if (dis->itemState & ODS_FOCUS)
            DrawFocusRect(dc, &rc);
    }

    LONG m_refs;
    UINT m_cmdFirst;
    bool m_itemAdded;
    HMENU m_hmenu = nullptr;
    std::wstring m_path;
    MenuItemData m_item;
    int m_loadedW = 0;
    int m_boxW = kThumbW;
    int m_maxW = kThumbMaxW;
    int m_maxH = kThumbMaxH;
    int m_pad = kPad;
    int m_iconSize = kIconSize;
    int m_iconGap = kIconGap;
    int m_textGap = kTextGap;
};

// ── Class factory ──────────────────────────────────────────────────────────

class CClassFactory : public IClassFactory
{
public:
    CClassFactory() : m_refs(1) { InterlockedIncrement(&g_dllRefs); }

    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override
    {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, IID_IClassFactory))
        {
            *ppv = static_cast<IClassFactory*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    }

    STDMETHODIMP_(ULONG) AddRef() override { return (ULONG)InterlockedIncrement(&m_refs); }

    STDMETHODIMP_(ULONG) Release() override
    {
        LONG refs = InterlockedDecrement(&m_refs);
        if (refs == 0) { InterlockedDecrement(&g_dllRefs); delete this; }
        return (ULONG)refs;
    }

    STDMETHODIMP CreateInstance(IUnknown* outer, REFIID riid, void** ppv) override
    {
        if (outer) return CLASS_E_NOAGGREGATION;
        CShellExt* ext = new (std::nothrow) CShellExt();
        if (!ext) return E_OUTOFMEMORY;
        HRESULT hr = ext->QueryInterface(riid, ppv);
        ext->Release();
        return hr;
    }

    STDMETHODIMP LockServer(BOOL lock) override
    {
        if (lock) InterlockedIncrement(&g_dllRefs);
        else InterlockedDecrement(&g_dllRefs);
        return S_OK;
    }

private:
    LONG m_refs;
};

// ── Registration ───────────────────────────────────────────────────────────

// Extensions the handler is registered for. Kept in sync with the image
// associations the installer writes.
static const wchar_t* kImageExtensions[] = {
    L".jpg", L".jpeg", L".png", L".gif", L".webp",
    L".bmp", L".tif", L".tiff", L".ico", L".avif"
};

static std::wstring ClsidString()
{
    wchar_t buf[64] = { 0 };
    StringFromGUID2(CLSID_CyberViewerShellExt, buf, 64);
    return buf;
}

static LONG WriteStringValue(HKEY root, const std::wstring& subkey, const wchar_t* name,
                             const std::wstring& value)
{
    HKEY key = nullptr;
    LONG rc = RegCreateKeyExW(root, subkey.c_str(), 0, nullptr, 0, KEY_WRITE, nullptr, &key, nullptr);
    if (rc != ERROR_SUCCESS) return rc;
    rc = RegSetValueExW(key, name, 0, REG_SZ, (const BYTE*)value.c_str(),
                        (DWORD)((value.size() + 1) * sizeof(wchar_t)));
    RegCloseKey(key);
    return rc;
}

STDAPI DllRegisterServer()
{
    std::wstring dllPath = GetModuleDirectory() + L"\\CyberViewerShellExt.dll";
    std::wstring clsid = ClsidString();

    // Per-user registration under HKCU: no elevation, and it matches how the
    // installer already writes file associations.
    std::wstring clsidKey = L"Software\\Classes\\CLSID\\" + clsid;
    WriteStringValue(HKEY_CURRENT_USER, clsidKey, nullptr, L"CyberViewer Preview");
    WriteStringValue(HKEY_CURRENT_USER, clsidKey + L"\\InprocServer32", nullptr, dllPath);
    WriteStringValue(HKEY_CURRENT_USER, clsidKey + L"\\InprocServer32", L"ThreadingModel", L"Apartment");

    for (const wchar_t* ext : kImageExtensions)
    {
        std::wstring key = std::wstring(L"Software\\Classes\\SystemFileAssociations\\") + ext +
                           L"\\shellex\\ContextMenuHandlers\\" + kHandlerName;
        WriteStringValue(HKEY_CURRENT_USER, key, nullptr, clsid);
    }

    SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
    return S_OK;
}

STDAPI DllUnregisterServer()
{
    std::wstring clsid = ClsidString();

    for (const wchar_t* ext : kImageExtensions)
    {
        std::wstring key = std::wstring(L"Software\\Classes\\SystemFileAssociations\\") + ext +
                           L"\\shellex\\ContextMenuHandlers\\" + kHandlerName;
        RegDeleteKeyW(HKEY_CURRENT_USER, key.c_str());
    }
    RegDeleteKeyW(HKEY_CURRENT_USER, (L"Software\\Classes\\CLSID\\" + clsid + L"\\InprocServer32").c_str());
    RegDeleteKeyW(HKEY_CURRENT_USER, (L"Software\\Classes\\CLSID\\" + clsid).c_str());

    SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, nullptr, nullptr);
    return S_OK;
}

// ── DLL exports ────────────────────────────────────────────────────────────

STDAPI DllGetClassObject(REFCLSID rclsid, REFIID riid, void** ppv)
{
    if (!ppv) return E_POINTER;
    *ppv = nullptr;
    if (!IsEqualCLSID(rclsid, CLSID_CyberViewerShellExt)) return CLASS_E_CLASSNOTAVAILABLE;

    CClassFactory* factory = new (std::nothrow) CClassFactory();
    if (!factory) return E_OUTOFMEMORY;
    HRESULT hr = factory->QueryInterface(riid, ppv);
    factory->Release();
    return hr;
}

STDAPI DllCanUnloadNow()
{
    return g_dllRefs == 0 ? S_OK : S_FALSE;
}

BOOL APIENTRY DllMain(HINSTANCE hInst, DWORD reason, LPVOID)
{
    if (reason == DLL_PROCESS_ATTACH)
    {
        g_hInst = hInst;
        DisableThreadLibraryCalls(hInst);
    }
    return TRUE;
}
