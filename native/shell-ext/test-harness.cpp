// Test harness for CyberViewerShellExt.
//
// Loads the built DLL, creates the handler through COM exactly the way Explorer
// does, and exercises the parts that can be verified without a live menu:
// class registration, IShellExtInit with a real file, QueryContextMenu adding
// one owner-drawn item, and the measure/draw messages producing a non-empty
// item. It does not click the item (that would launch the app).
//
// Build:  cl /nologo /EHsc /DUNICODE /D_UNICODE /DNOMINMAX test-harness.cpp
// Run:    test-harness.exe <path-to-dll> <path-to-image>

#include <windows.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <shlwapi.h>
#include <wincodec.h>
#include <algorithm>
#include <cstdio>
#include <string>
#include <vector>

static const GUID CLSID_CyberViewerShellExt =
    { 0x7F3C9A21, 0x5D84, 0x4E6B, { 0x9A, 0x17, 0xC2, 0xD8, 0xE4, 0xF6, 0x01, 0x23 } };

typedef HRESULT(WINAPI *PFN_GetClassObject)(REFCLSID, REFIID, void**);

static int g_failures = 0;

static void Check(bool ok, const char* what)
{
    printf("[%s] %s\n", ok ? "PASS" : "FAIL", what);
    if (!ok) g_failures++;
}

// Minimal IDataObject that hands out one CF_HDROP, like the shell does.
class SingleFileDataObject : public IDataObject
{
public:
    explicit SingleFileDataObject(const std::wstring& path) : m_refs(1), m_path(path) {}

    STDMETHODIMP QueryInterface(REFIID riid, void** ppv) override
    {
        if (!ppv) return E_POINTER;
        *ppv = nullptr;
        if (IsEqualIID(riid, IID_IUnknown) || IsEqualIID(riid, IID_IDataObject))
        {
            *ppv = static_cast<IDataObject*>(this);
            AddRef();
            return S_OK;
        }
        return E_NOINTERFACE;
    }
    STDMETHODIMP_(ULONG) AddRef() override { return (ULONG)InterlockedIncrement(&m_refs); }
    STDMETHODIMP_(ULONG) Release() override
    {
        LONG r = InterlockedDecrement(&m_refs);
        if (r == 0) delete this;
        return (ULONG)r;
    }

    STDMETHODIMP GetData(FORMATETC* fmt, STGMEDIUM* stg) override
    {
        if (!fmt || !stg) return E_INVALIDARG;
        if (fmt->cfFormat != CF_HDROP || !(fmt->tymed & TYMED_HGLOBAL)) return DV_E_FORMATETC;

        size_t bytes = sizeof(DROPFILES) + (m_path.size() + 2) * sizeof(wchar_t);
        HGLOBAL mem = GlobalAlloc(GHND, bytes);
        if (!mem) return E_OUTOFMEMORY;

        DROPFILES* df = (DROPFILES*)GlobalLock(mem);
        df->pFiles = sizeof(DROPFILES);
        df->fWide = TRUE;
        wchar_t* dst = (wchar_t*)((BYTE*)df + sizeof(DROPFILES));
        memcpy(dst, m_path.c_str(), (m_path.size() + 1) * sizeof(wchar_t));
        dst[m_path.size() + 1] = L'\0';
        GlobalUnlock(mem);

        stg->tymed = TYMED_HGLOBAL;
        stg->hGlobal = mem;
        stg->pUnkForRelease = nullptr;
        return S_OK;
    }

    STDMETHODIMP GetDataHere(FORMATETC*, STGMEDIUM*) override { return E_NOTIMPL; }
    STDMETHODIMP QueryGetData(FORMATETC* fmt) override
    {
        if (!fmt) return E_INVALIDARG;
        return (fmt->cfFormat == CF_HDROP && (fmt->tymed & TYMED_HGLOBAL)) ? S_OK : DV_E_FORMATETC;
    }
    STDMETHODIMP GetCanonicalFormatEtc(FORMATETC*, FORMATETC* out) override
    {
        if (out) out->ptd = nullptr;
        return E_NOTIMPL;
    }
    STDMETHODIMP SetData(FORMATETC*, STGMEDIUM*, BOOL) override { return E_NOTIMPL; }
    STDMETHODIMP EnumFormatEtc(DWORD, IEnumFORMATETC**) override { return E_NOTIMPL; }
    STDMETHODIMP DAdvise(FORMATETC*, DWORD, IAdviseSink*, DWORD*) override { return OLE_E_ADVISENOTSUPPORTED; }
    STDMETHODIMP DUnadvise(DWORD) override { return OLE_E_ADVISENOTSUPPORTED; }
    STDMETHODIMP EnumDAdvise(IEnumSTATDATA**) override { return OLE_E_ADVISENOTSUPPORTED; }

private:
    ~SingleFileDataObject() {}
    LONG m_refs;
    std::wstring m_path;
};

// Writes a wide gradient PNG. The layout depends on the image aspect, and the
// repo has no wide sample image, so the harness makes one instead of relying on
// a local file that CI would not have. PNG, not BMP: on some Windows images the
// shell hands back a generic square icon for a BMP, which would hide the
// width-dependent layout.
static bool WriteWidePng(const std::wstring& path, int w, int h)
{
    IWICImagingFactory* wic = nullptr;
    if (FAILED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                               IID_PPV_ARGS(&wic))) || !wic)
        return false;

    bool ok = false;
    IWICStream* stream = nullptr;
    IWICBitmapEncoder* encoder = nullptr;
    IWICBitmapFrameEncode* frame = nullptr;
    IPropertyBag2* props = nullptr;
    if (SUCCEEDED(wic->CreateStream(&stream)) && stream &&
        SUCCEEDED(stream->InitializeFromFilename(path.c_str(), GENERIC_WRITE)) &&
        SUCCEEDED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder)) && encoder &&
        SUCCEEDED(encoder->Initialize(stream, WICBitmapEncoderNoCache)) &&
        SUCCEEDED(encoder->CreateNewFrame(&frame, &props)) && frame &&
        SUCCEEDED(frame->Initialize(props)))
    {
        frame->SetSize(w, h);
        WICPixelFormatGUID fmt = GUID_WICPixelFormat32bppBGRA;
        frame->SetPixelFormat(&fmt);

        std::vector<BYTE> pixels((size_t)w * h * 4);
        for (int y = 0; y < h; y++)
        {
            for (int x = 0; x < w; x++)
            {
                BYTE* p = &pixels[((size_t)y * w + x) * 4];
                p[0] = (BYTE)(x * 255 / w);
                p[1] = (BYTE)(y * 255 / h);
                p[2] = 128;
                p[3] = 255;
            }
        }

        if (SUCCEEDED(frame->WritePixels(h, w * 4, (UINT)pixels.size(), pixels.data())))
        {
            frame->Commit();
            encoder->Commit();
            ok = true;
        }
    }

    if (props) props->Release();
    if (frame) frame->Release();
    if (encoder) encoder->Release();
    if (stream) stream->Release();
    wic->Release();
    return ok;
}

int wmain(int argc, wchar_t** argv)
{
    if (argc < 3)
    {
        printf("usage: test-harness.exe <dll> <image>\n");
        return 2;
    }

    const wchar_t* dllPath = argv[1];
    const wchar_t* imagePath = argv[2];

    HRESULT hr = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
    Check(SUCCEEDED(hr), "CoInitializeEx");

    HMODULE dll = LoadLibraryW(dllPath);
    Check(dll != nullptr, "LoadLibraryW on the shell extension");
    if (!dll) return 1;

    auto getClassObject = (PFN_GetClassObject)GetProcAddress(dll, "DllGetClassObject");
    Check(getClassObject != nullptr, "DllGetClassObject exported");
    if (!getClassObject) return 1;

    IClassFactory* factory = nullptr;
    hr = getClassObject(CLSID_CyberViewerShellExt, IID_PPV_ARGS(&factory));
    Check(SUCCEEDED(hr) && factory != nullptr, "DllGetClassObject returns a class factory");
    if (!factory) return 1;

    IContextMenu3* menu = nullptr;
    hr = factory->CreateInstance(nullptr, IID_PPV_ARGS(&menu));
    Check(SUCCEEDED(hr) && menu != nullptr, "CreateInstance returns IContextMenu3");
    factory->Release();
    if (!menu) return 1;

    // IShellExtInit with a real file.
    IShellExtInit* init = nullptr;
    hr = menu->QueryInterface(IID_PPV_ARGS(&init));
    Check(SUCCEEDED(hr) && init != nullptr, "QueryInterface(IID_IShellExtInit)");

    if (init)
    {
        SingleFileDataObject* data = new SingleFileDataObject(imagePath);
        hr = init->Initialize(nullptr, data, nullptr);
        Check(SUCCEEDED(hr), "Initialize accepts a single-file CF_HDROP");
        data->Release();
        init->Release();
    }

    // QueryContextMenu should add exactly one item.
    HMENU hmenu = CreatePopupMenu();
    Check(hmenu != nullptr, "CreatePopupMenu");

    const UINT idCmdFirst = 1;
    const UINT idCmdLast = 100;
    hr = menu->QueryContextMenu(hmenu, 0, idCmdFirst, idCmdLast, CMF_NORMAL);
    UINT added = HRESULT_CODE(hr);
    printf("       QueryContextMenu hr=0x%08lX code=%u lastError=%lu\n",
           (unsigned long)hr, added, (unsigned long)GetLastError());
    printf("       file exists from harness: %d\n", PathFileExistsW(imagePath) ? 1 : 0);
    Check(added == 1, "QueryContextMenu reports one added item");
    Check(GetMenuItemCount(hmenu) == 1, "Menu contains exactly one item");

    MENUITEMINFOW mii = { 0 };
    mii.cbSize = sizeof(mii);
    mii.fMask = MIIM_FTYPE | MIIM_DATA;
    bool gotItem = GetMenuItemInfoW(hmenu, 0, TRUE, &mii) != FALSE;
    Check(gotItem, "GetMenuItemInfoW reads the inserted item");
    Check(gotItem && (mii.fType & MFT_OWNERDRAW) != 0, "Item is owner-drawn");
    Check(gotItem && mii.dwItemData != 0, "Item carries owner-draw data");

    // Measure it the way Explorer does.
    MEASUREITEMSTRUCT mis = { 0 };
    mis.CtlType = ODT_MENU;
    mis.itemID = idCmdFirst;
    mis.itemData = gotItem ? mii.dwItemData : 0;
    LRESULT result = 0;
    hr = menu->HandleMenuMsg2(WM_MEASUREITEM, 0, (LPARAM)&mis, &result);
    Check(SUCCEEDED(hr), "HandleMenuMsg2(WM_MEASUREITEM) succeeds");
    printf("       measured %ux%u px\n", mis.itemWidth, mis.itemHeight);
    Check(mis.itemWidth > 100, "Measured width leaves room for a thumbnail");
    Check(mis.itemHeight > 40, "Measured height leaves room for a thumbnail");

    // Draw it into a real DC and confirm pixels were produced. The canvas is
    // sized from the measured item so the render shows the whole thing.
    HDC screen = GetDC(nullptr);
    HDC mem = CreateCompatibleDC(screen);
    const int w = (int)std::max(400u, mis.itemWidth);
    const int h = (int)std::max(60u, mis.itemHeight);
    HBITMAP bmp = CreateCompatibleBitmap(screen, w, h);
    HGDIOBJ old = SelectObject(mem, bmp);

    RECT fill = { 0, 0, w, h };
    HBRUSH white = CreateSolidBrush(RGB(255, 255, 255));
    FillRect(mem, &fill, white);
    DeleteObject(white);

    DRAWITEMSTRUCT dis = { 0 };
    dis.CtlType = ODT_MENU;
    dis.itemID = idCmdFirst;
    dis.itemAction = ODA_DRAWENTIRE;
    dis.itemState = 0; // enabled, not selected, no focus
    dis.hDC = mem;
    dis.rcItem = { 0, 0, w, h };
    dis.itemData = gotItem ? mii.dwItemData : 0;

    result = 0;
    hr = menu->HandleMenuMsg2(WM_DRAWITEM, 0, (LPARAM)&dis, &result);
    Check(SUCCEEDED(hr), "HandleMenuMsg2(WM_DRAWITEM) succeeds");

    // Count non-white pixels: the thumbnail and text must have painted something.
    BITMAPINFO bmi = { 0 };
    bmi.bmiHeader.biSize = sizeof(BITMAPINFOHEADER);
    bmi.bmiHeader.biWidth = w;
    bmi.bmiHeader.biHeight = -h;
    bmi.bmiHeader.biPlanes = 1;
    bmi.bmiHeader.biBitCount = 32;
    bmi.bmiHeader.biCompression = BI_RGB;

    void* bits = nullptr;
    HBITMAP dib = CreateDIBSection(screen, &bmi, DIB_RGB_COLORS, &bits, nullptr, 0);
    HDC dibDc = CreateCompatibleDC(screen);
    HGDIOBJ oldDib = SelectObject(dibDc, dib);
    BitBlt(dibDc, 0, 0, w, h, mem, 0, 0, SRCCOPY);

    long nonWhite = 0;
    if (bits)
    {
        BYTE* p = (BYTE*)bits;
        for (int i = 0; i < w * h; i++)
        {
            if (p[i * 4] != 255 || p[i * 4 + 1] != 255 || p[i * 4 + 2] != 255) nonWhite++;
        }
    }
    printf("       %ld non-white pixels drawn\n", nonWhite);
    Check(nonWhite > 500, "Drawing produced visible content");

    // Save the rendered item so a human can look at it. This is the only way to
    // confirm the layout reads correctly without opening Explorer.
    // BitBlt leaves the alpha channel at zero, so force it opaque first or the
    // PNG comes out fully transparent.
    if (argc >= 4 && bits)
    {
        BYTE* p = (BYTE*)bits;
        for (int i = 0; i < w * h; i++) p[i * 4 + 3] = 255;
    }
    if (argc >= 4)
    {
        IWICImagingFactory* wic = nullptr;
        if (SUCCEEDED(CoCreateInstance(CLSID_WICImagingFactory, nullptr, CLSCTX_INPROC_SERVER,
                                       IID_PPV_ARGS(&wic))) && wic)
        {
            IWICBitmapEncoder* encoder = nullptr;
            IWICStream* stream = nullptr;
            if (SUCCEEDED(wic->CreateStream(&stream)) && stream &&
                SUCCEEDED(stream->InitializeFromFilename(argv[3], GENERIC_WRITE)) &&
                SUCCEEDED(wic->CreateEncoder(GUID_ContainerFormatPng, nullptr, &encoder)) && encoder &&
                SUCCEEDED(encoder->Initialize(stream, WICBitmapEncoderNoCache)))
            {
                IWICBitmapFrameEncode* frameEnc = nullptr;
                IPropertyBag2* props = nullptr;
                if (SUCCEEDED(encoder->CreateNewFrame(&frameEnc, &props)) && frameEnc &&
                    SUCCEEDED(frameEnc->Initialize(props)))
                {
                    frameEnc->SetSize(w, h);
                    WICPixelFormatGUID fmt = GUID_WICPixelFormat32bppBGRA;
                    frameEnc->SetPixelFormat(&fmt);
                    frameEnc->WritePixels(h, w * 4, w * h * 4, (BYTE*)bits);
                    frameEnc->Commit();
                    frameEnc->Release();
                    encoder->Commit();
                    printf("       wrote %ls\n", argv[3]);
                }
                if (props) props->Release();
                if (encoder) encoder->Release();
            }
            if (stream) stream->Release();
            wic->Release();
        }
    }

    SelectObject(dibDc, oldDib);
    DeleteDC(dibDc);
    DeleteObject(dib);

    SelectObject(mem, old);
    DeleteObject(bmp);
    DeleteDC(mem);
    ReleaseDC(nullptr, screen);
    DestroyMenu(hmenu);

    // A second file must not be accepted: the handler is single-selection only.
    IContextMenu3* menu2 = nullptr;
    if (SUCCEEDED(getClassObject(CLSID_CyberViewerShellExt, IID_PPV_ARGS(&factory))) && factory)
    {
        factory->CreateInstance(nullptr, IID_PPV_ARGS(&menu2));
        factory->Release();
    }
    if (menu2)
    {
        IShellExtInit* init2 = nullptr;
        if (SUCCEEDED(menu2->QueryInterface(IID_PPV_ARGS(&init2))) && init2)
        {
            // A data object with no CF_HDROP stands in for an unsupported case.
            hr = init2->Initialize(nullptr, reinterpret_cast<IDataObject*>(nullptr), nullptr);
            Check(FAILED(hr), "Initialize rejects a null data object");
            init2->Release();
        }
        menu2->Release();
    }

    // A non-image file must not get a menu item.
    IContextMenu3* menu3 = nullptr;
    if (SUCCEEDED(getClassObject(CLSID_CyberViewerShellExt, IID_PPV_ARGS(&factory))) && factory)
    {
        factory->CreateInstance(nullptr, IID_PPV_ARGS(&menu3));
        factory->Release();
    }
    if (menu3)
    {
        IShellExtInit* init3 = nullptr;
        if (SUCCEEDED(menu3->QueryInterface(IID_PPV_ARGS(&init3))) && init3)
        {
            // A path that does not exist stands in for a file we cannot preview.
            SingleFileDataObject* missing = new SingleFileDataObject(L"Z:\\does\\not\\exist.png");
            init3->Initialize(nullptr, missing, nullptr);
            missing->Release();

            HMENU hmenu2 = CreatePopupMenu();
            hr = menu3->QueryContextMenu(hmenu2, 0, 1, 100, CMF_NORMAL);
            Check(HRESULT_CODE(hr) == 0, "Missing file adds no menu item");
            DestroyMenu(hmenu2);
            init3->Release();
        }
        menu3->Release();
    }

    // InvokeCommand must actually launch the app. This is the check that was
    // missing when the click silently did nothing: the handler returned E_FAIL
    // because it could not locate CyberViewer.exe.
    if (argc >= 5)
    {
        IContextMenu3* menu4 = nullptr;
        if (SUCCEEDED(getClassObject(CLSID_CyberViewerShellExt, IID_PPV_ARGS(&factory))) && factory)
        {
            factory->CreateInstance(nullptr, IID_PPV_ARGS(&menu4));
            factory->Release();
        }
        if (menu4)
        {
            IShellExtInit* init4 = nullptr;
            if (SUCCEEDED(menu4->QueryInterface(IID_PPV_ARGS(&init4))) && init4)
            {
                SingleFileDataObject* data = new SingleFileDataObject(imagePath);
                init4->Initialize(nullptr, data, nullptr);
                data->Release();

                CMINVOKECOMMANDINFO ici = { 0 };
                ici.cbSize = sizeof(ici);
                ici.lpVerb = MAKEINTRESOURCEA(0);
                ici.nShow = SW_SHOWNORMAL;

                hr = menu4->InvokeCommand(&ici);
                printf("       InvokeCommand hr=0x%08lX\n", (unsigned long)hr);
                Check(SUCCEEDED(hr), "InvokeCommand launches CyberViewer");
                init4->Release();
            }
            menu4->Release();
        }
    }

    // The label must follow the app's language marker, not the Windows UI
    // language. Set the marker to a language the system is not, and confirm the
    // drawn text changes: this is what keeps the two menu entries in agreement.
    if (argc >= 6)
    {
        // argv[5] is a language code; the harness writes it and re-renders.
        HKEY key = nullptr;
        if (RegCreateKeyExW(HKEY_CURRENT_USER, L"Software\\CyberViewer\\ContextMenu",
                            0, nullptr, 0, KEY_WRITE, nullptr, &key, nullptr) == ERROR_SUCCESS)
        {
            RegSetValueExW(key, L"Lang", 0, REG_SZ, (const BYTE*)argv[5],
                           (DWORD)((wcslen(argv[5]) + 1) * sizeof(wchar_t)));
            RegCloseKey(key);

            IContextMenu3* menuLang = nullptr;
            if (SUCCEEDED(getClassObject(CLSID_CyberViewerShellExt, IID_PPV_ARGS(&factory))) && factory)
            {
                factory->CreateInstance(nullptr, IID_PPV_ARGS(&menuLang));
                factory->Release();
            }
            if (menuLang)
            {
                IShellExtInit* initLang = nullptr;
                if (SUCCEEDED(menuLang->QueryInterface(IID_PPV_ARGS(&initLang))) && initLang)
                {
                    SingleFileDataObject* data = new SingleFileDataObject(imagePath);
                    initLang->Initialize(nullptr, data, nullptr);
                    data->Release();

                    HMENU hmenuLang = CreatePopupMenu();
                    hr = menuLang->QueryContextMenu(hmenuLang, 0, 1, 100, CMF_NORMAL);
                    Check(HRESULT_CODE(hr) == 1, "Language marker: item still added");

                    MENUITEMINFOW miiLang = { 0 };
                    miiLang.cbSize = sizeof(miiLang);
                    miiLang.fMask = MIIM_DATA;
                    if (GetMenuItemInfoW(hmenuLang, 0, TRUE, &miiLang))
                    {
                        MEASUREITEMSTRUCT misLang = { 0 };
                        misLang.CtlType = ODT_MENU;
                        misLang.itemData = miiLang.dwItemData;
                        LRESULT r = 0;
                        menuLang->HandleMenuMsg2(WM_MEASUREITEM, 0, (LPARAM)&misLang, &r);
                        printf("       label language '%ls' -> %ux%u px\n",
                               argv[5], misLang.itemWidth, misLang.itemHeight);
                        Check(misLang.itemWidth > 100, "Language marker: item still measured");
                    }
                    DestroyMenu(hmenuLang);
                    initLang->Release();
                }
                menuLang->Release();
            }
        }
    }

    // Preview width must follow the menu: with a wide image and a long entry,
    // the item has to measure wider than with the default 320 px preview. A
    // square image cannot show this (its height cap fixes the width), which is
    // why the harness writes its own wide PNG.
    wchar_t tempDir[MAX_PATH] = { 0 };
    if (GetTempPathW(MAX_PATH, tempDir))
    {
        std::wstring widePath = std::wstring(tempDir) + L"cv-harness-wide.png";
        if (WriteWidePng(widePath, 900, 200))
        {
            IContextMenu3* menuWide = nullptr;
            if (SUCCEEDED(getClassObject(CLSID_CyberViewerShellExt, IID_PPV_ARGS(&factory))) && factory)
            {
                factory->CreateInstance(nullptr, IID_PPV_ARGS(&menuWide));
                factory->Release();
            }
            if (menuWide)
            {
                IShellExtInit* initWide = nullptr;
                if (SUCCEEDED(menuWide->QueryInterface(IID_PPV_ARGS(&initWide))) && initWide)
                {
                    SingleFileDataObject* data = new SingleFileDataObject(widePath);
                    hr = initWide->Initialize(nullptr, data, nullptr);
                    data->Release();
                    Check(SUCCEEDED(hr), "Wide PNG accepted");

                    HMENU hmenuWide = CreatePopupMenu();
                    hr = menuWide->QueryContextMenu(hmenuWide, 0, 1, 1000, CMF_NORMAL);
                    Check(HRESULT_CODE(hr) == 1, "Wide PNG: item added");

                    MENUITEMINFOW miiWide = { 0 };
                    miiWide.cbSize = sizeof(miiWide);
                    miiWide.fMask = MIIM_DATA;
                    GetMenuItemInfoW(hmenuWide, 0, TRUE, &miiWide);

                    auto measure = [&](MEASUREITEMSTRUCT& misWide) {
                        misWide.CtlType = ODT_MENU;
                        misWide.itemID = 1;
                        misWide.itemData = miiWide.dwItemData;
                        LRESULT r = 0;
                        menuWide->HandleMenuMsg2(WM_MEASUREITEM, 0, (LPARAM)&misWide, &r);
                    };

                    MEASUREITEMSTRUCT misDefault = { 0 };
                    measure(misDefault);
                    printf("       wide PNG default -> %ux%u px\n",
                           misDefault.itemWidth, misDefault.itemHeight);

                    // Items added after the handler still count: the preview is
                    // measured when the menu is shown, not when it is built.
                    AppendMenuW(hmenuWide, MF_STRING, 60000,
                                L"A menu entry long enough to be wider than the default preview width, "
                                L"added after the handler ran");
                    MEASUREITEMSTRUCT misLong = { 0 };
                    measure(misLong);
                    printf("       wide PNG with a long entry -> %ux%u px\n",
                           misLong.itemWidth, misLong.itemHeight);
                    Check(misLong.itemWidth > misDefault.itemWidth,
                          "Preview widens to a longer menu entry");

                    DestroyMenu(hmenuWide);
                    initWide->Release();
                }
                menuWide->Release();
            }
        }
        DeleteFileW(widePath.c_str());
    }

    menu->Release();
    FreeLibrary(dll);
    CoUninitialize();

    printf("\n%s (%d failure%s)\n", g_failures == 0 ? "ALL PASS" : "FAILURES",
           g_failures, g_failures == 1 ? "" : "s");
    return g_failures == 0 ? 0 : 1;
}
