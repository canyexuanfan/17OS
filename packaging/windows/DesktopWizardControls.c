#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>
#include <windowsx.h>
#include <math.h>

/* ============================================================================
   Minimal GDI+ Flat C API Declarations (Pure ANSI C, links against gdiplus.lib)
   ============================================================================ */
typedef int GpStatus;
typedef void GpGraphics;
typedef void GpBrush;
typedef void GpSolidFill;
typedef void GpLineGradient;
typedef void GpPen;
typedef void GpPath;
typedef DWORD ARGB;

typedef struct {
    float X;
    float Y;
    float Width;
    float Height;
} GpRectF;

typedef struct {
    float X;
    float Y;
} GpPointF;

typedef struct {
    UINT32 GdiplusVersion;
    void *DebugEventCallback;
    BOOL SuppressBackgroundThread;
    BOOL SuppressExternalCodecs;
} GdiplusStartupInput;

enum {
    SmoothingModeHighQuality = 2,
    SmoothingModeAntiAlias = 4,
    UnitPixel = 2,
    FillModeAlternate = 0,
    LinearGradientModeHorizontal = 0,
    LinearGradientModeVertical = 1,
    LineCapRound = 2
};

extern GpStatus WINAPI GdiplusStartup(ULONG_PTR *token, const GdiplusStartupInput *input, void *output);
extern GpStatus WINAPI GdipCreateFromHDC(HDC hdc, GpGraphics **graphics);
extern GpStatus WINAPI GdipDeleteGraphics(GpGraphics *graphics);
extern GpStatus WINAPI GdipSetSmoothingMode(GpGraphics *graphics, int smoothingMode);
extern GpStatus WINAPI GdipCreatePath(int brushMode, GpPath **path);
extern GpStatus WINAPI GdipDeletePath(GpPath *path);
extern GpStatus WINAPI GdipAddPathArc(GpPath *path, float x, float y, float width, float height, float startAngle, float sweepAngle);
extern GpStatus WINAPI GdipAddPathLine(GpPath *path, float x1, float y1, float x2, float y2);
extern GpStatus WINAPI GdipClosePathFigure(GpPath *path);
extern GpStatus WINAPI GdipCreateSolidFill(ARGB color, GpSolidFill **brush);
extern GpStatus WINAPI GdipCreateLineBrushFromRect(const GpRectF *rect, ARGB color1, ARGB color2, int mode, int wrapMode, GpLineGradient **lineGradient);
extern GpStatus WINAPI GdipDeleteBrush(GpBrush *brush);
extern GpStatus WINAPI GdipFillPath(GpGraphics *graphics, GpBrush *brush, GpPath *path);
extern GpStatus WINAPI GdipFillEllipse(GpGraphics *graphics, GpBrush *brush, float x, float y, float width, float height);
extern GpStatus WINAPI GdipCreatePen1(ARGB color, float width, int unit, GpPen **pen);
extern GpStatus WINAPI GdipSetPenStartCap(GpPen *pen, int startCap);
extern GpStatus WINAPI GdipSetPenEndCap(GpPen *pen, int endCap);
extern GpStatus WINAPI GdipDeletePen(GpPen *pen);
extern GpStatus WINAPI GdipDrawPath(GpGraphics *graphics, GpPen *pen, GpPath *path);
extern GpStatus WINAPI GdipDrawEllipse(GpGraphics *graphics, GpPen *pen, float x, float y, float width, float height);
extern GpStatus WINAPI GdipDrawLine(GpGraphics *graphics, GpPen *pen, float x1, float y1, float x2, float y2);

#define MAKE_ARGB(a, r, g, b) (((ARGB)(BYTE)(a) << 24) | ((ARGB)(BYTE)(r) << 16) | ((ARGB)(BYTE)(g) << 8) | (ARGB)(BYTE)(b))
#define COLORREF_TO_ARGB(a, c) MAKE_ARGB((a), GetRValue(c), GetGValue(c), GetBValue(c))

static ULONG_PTR g_gdipToken = 0;

static BOOL ensure_gdiplus(void)
{
    if (!g_gdipToken) {
        GdiplusStartupInput input = {1, NULL, FALSE, FALSE};
        if (GdiplusStartup(&g_gdipToken, &input, NULL) != 0) {
            g_gdipToken = 0;
            return FALSE;
        }
    }
    return TRUE;
}

static BOOL animations_enabled(void)
{
    BOOL anim = TRUE;
    HIGHCONTRASTW hc = {sizeof(hc), 0, NULL};
    if (SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof(hc), &hc, 0) && (hc.dwFlags & HCF_HIGHCONTRASTON))
        return FALSE;
    if (SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &anim, 0) && !anim)
        return FALSE;
    return TRUE;
}

static BOOL high_contrast(void)
{
    HIGHCONTRASTW contrast = {sizeof(contrast), 0, NULL};
    return SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof(contrast), &contrast, 0) &&
           (contrast.dwFlags & HCF_HIGHCONTRASTON) != 0;
}

/* ============================================================================
   Warm Studio Design Tokens (Aligned with 十七°OS Desktop Shell)
   ============================================================================ */
enum { Secondary = 0, Primary = 1, Choice = 2, CaptionClose = 3, CaptionMinimize = 4, CaptionMaximize = 5, PrimaryArrow = 6 };
enum { WizardBackId = 3 };
enum { CaptionCloseId = 4301, CaptionMinimizeId, CaptionMaximizeId };
enum { PageNone = 0, PageWelcome = 1, PageDestination = 2, PageInstalling = 3, PageCompleteOk = 4, PageCompleteFail = 5 };
enum { TimerButtonAnim = 7001, TimerPageAnim = 7002, TimerProgressAnim = 7003, TimerFrameAnim = 7004 };

static const COLORREF colCanvas     = RGB(243, 242, 237); /* #F3F2ED outer warm stone */
static const COLORREF colPaper      = RGB(250, 249, 245); /* #FAF9F5 studio island */
static const COLORREF colRaised     = RGB(255, 255, 255); /* #FFFFFF elevated card */
static const COLORREF colRecessed   = RGB(245, 245, 240); /* #F5F5F0 inset path box */
static const COLORREF colEdge       = RGB(218, 224, 221); /* #DAE0DD subtle border */
static const COLORREF colEdgeSoft   = RGB(232, 236, 233); /* #E8ECE9 hairline divider */
static const COLORREF colInk        = RGB(19, 32, 30);    /* #13201E primary ink */
static const COLORREF colInkSoft    = RGB(78, 94, 91);    /* #4E5E5B secondary copy */
static const COLORREF colMuted      = RGB(122, 137, 134); /* #7A8986 muted hint */
static const COLORREF colAccent     = RGB(15, 118, 106);  /* #0F766A emerald teal */
static const COLORREF colAccentTop  = RGB(20, 137, 123);  /* #14897B gradient top */
static const COLORREF colAccentDark = RGB(11, 94, 84);    /* #0B5E54 hover/active */
static const COLORREF colWash       = RGB(230, 242, 238); /* #E6F2EE accent tint */
static const COLORREF colTrack      = RGB(224, 233, 229); /* #E0E9E5 progress track */
static const COLORREF colDangerBg   = RGB(250, 237, 233); /* #FAEDE9 error notice */
static const COLORREF colDangerInk  = RGB(134, 57, 45);   /* #86392D error ink */

typedef struct {
    UINT role;
    BOOL hover;
    int hoverAlpha;   /* 0..255 smooth hover interpolation */
    int checkAlpha;   /* 0..255 smooth checkbox checkmark draw */
    BOOL lastChecked;
    BOOL timerRunning;
    HWND tooltip;
    WCHAR tip[160];
} ButtonAppearance;

typedef struct {
    HWND close;
    HWND minimize;
    HWND maximize;
    HWND page;
    BOOL regionReady;
    BOOL maximized;
    BOOL dwmRounded;
    HFONT titleFont;
    HFONT titleCjkFont;
    HFONT pillFont;
    HFONT footerFont;
    HICON mark;
    UINT dpi;
    int stage;         /* 1..4 active wizard step, 5 = error */
    int stageAnim;     /* 0..255 step pill glide */
    int hoveredHeader; /* -1, 0 = version badge, 1..4 = stepper pills */
    HWND headerTip;
    WCHAR title[64];
    WCHAR version[32];
} FrameAppearance;

typedef struct {
    int kind;
    UINT dpi;
    int enterStep;     /* 0..16 entrance ease-out rise */
    int breathTick;    /* gentle breathing halo phase on welcome */
    int hoveredCard;   /* -1 or 0..2 feature card hover on welcome */
    BOOL activeWindow;
    HICON heroIcon;
    HFONT headingFont;
    HFONT subtitleFont;
    HFONT badgeFont;
    HFONT cardTitleFont;
    HFONT cardBodyFont;
    HWND tooltip;
    WCHAR diskInfo[96];
    BOOL diskPlenty;
    WCHAR failTitle[160];
    WCHAR failDetail[768];
} PageAppearance;

typedef struct {
    HWND value;
    int targetPermille; /* 0..1000 */
    int visualPermille; /* 0..1000 smooth spring */
    int shimmerPhase;   /* 0..1000 traveling specular wave */
    int lastPercent;
    BOOL timerActive;
    HFONT pillFont;
} ProgressAppearance;

static LRESULT CALLBACK frame_proc(HWND, UINT, WPARAM, LPARAM, UINT_PTR, DWORD_PTR);
static LRESULT CALLBACK button_proc(HWND, UINT, WPARAM, LPARAM, UINT_PTR, DWORD_PTR);
static LRESULT CALLBACK path_proc(HWND, UINT, WPARAM, LPARAM, UINT_PTR, DWORD_PTR);
static LRESULT CALLBACK page_backdrop_proc(HWND, UINT, WPARAM, LPARAM, UINT_PTR, DWORD_PTR);

static int dip(int value, UINT dpi)
{
    return MulDiv(value, (int)dpi, 96);
}

static float dipf(float value, UINT dpi)
{
    return value * (float)dpi / 96.0f;
}

static COLORREF blend_rgb(COLORREF a, COLORREF b, int alpha255)
{
    int inv = 255 - alpha255;
    return RGB((GetRValue(a) * inv + GetRValue(b) * alpha255) / 255,
               (GetGValue(a) * inv + GetGValue(b) * alpha255) / 255,
               (GetBValue(a) * inv + GetBValue(b) * alpha255) / 255);
}

static float ease_out_cubic(float t)
{
    float inv;
    if (t <= 0.0f) return 0.0f;
    if (t >= 1.0f) return 1.0f;
    inv = 1.0f - t;
    return 1.0f - inv * inv * inv;
}

static HICON load_wizard_mark(int size)
{
    return (HICON)LoadImageW(GetModuleHandleW(NULL), MAKEINTRESOURCEW(103), IMAGE_ICON, size, size, 0);
}

/* ============================================================================
   GDI+ Anti-Aliased Vector Primitives
   ============================================================================ */
static GpPath *create_round_path(float x, float y, float w, float h, float r)
{
    GpPath *path = NULL;
    float d;
    if (w <= 0.0f || h <= 0.0f) return NULL;
    if (r * 2.0f > w) r = w * 0.5f;
    if (r * 2.0f > h) r = h * 0.5f;
    if (GdipCreatePath(FillModeAlternate, &path) != 0 || !path) return NULL;
    if (r <= 0.5f) {
        GdipAddPathLine(path, x, y, x + w, y);
        GdipAddPathLine(path, x + w, y, x + w, y + h);
        GdipAddPathLine(path, x + w, y + h, x, y + h);
        GdipClosePathFigure(path);
        return path;
    }
    d = r * 2.0f;
    GdipAddPathArc(path, x, y, d, d, 180.0f, 90.0f);
    GdipAddPathArc(path, x + w - d, y, d, d, 270.0f, 90.0f);
    GdipAddPathArc(path, x + w - d, y + h - d, d, d, 0.0f, 90.0f);
    GdipAddPathArc(path, x, y + h - d, d, d, 90.0f, 90.0f);
    GdipClosePathFigure(path);
    return path;
}

static void aa_round_box(GpGraphics *g, float x, float y, float w, float h, float r,
                         ARGB fill, ARGB fillBottom, ARGB border, float borderW)
{
    GpPath *path = create_round_path(x, y, w, h, r);
    if (!path) return;
    if ((fill >> 24) != 0) {
        if (fillBottom != 0 && fillBottom != fill) {
            GpRectF gr = {x, y - 0.5f, w, h + 1.0f};
            GpLineGradient *grad = NULL;
            if (GdipCreateLineBrushFromRect(&gr, fill, fillBottom, LinearGradientModeVertical, 0, &grad) == 0 && grad) {
                GdipFillPath(g, (GpBrush *)grad, path);
                GdipDeleteBrush((GpBrush *)grad);
            }
        } else {
            GpSolidFill *brush = NULL;
            if (GdipCreateSolidFill(fill, &brush) == 0 && brush) {
                GdipFillPath(g, (GpBrush *)brush, path);
                GdipDeleteBrush((GpBrush *)brush);
            }
        }
    }
    if ((border >> 24) != 0 && borderW > 0.0f) {
        GpPen *pen = NULL;
        if (GdipCreatePen1(border, borderW, UnitPixel, &pen) == 0 && pen) {
            GdipDrawPath(g, pen, path);
            GdipDeletePen(pen);
        }
    }
    GdipDeletePath(path);
}

static void aa_circle(GpGraphics *g, float cx, float cy, float radius, ARGB fill, ARGB stroke, float strokeW)
{
    if ((fill >> 24) != 0) {
        GpSolidFill *b = NULL;
        if (GdipCreateSolidFill(fill, &b) == 0 && b) {
            GdipFillEllipse(g, (GpBrush *)b, cx - radius, cy - radius, radius * 2.0f, radius * 2.0f);
            GdipDeleteBrush((GpBrush *)b);
        }
    }
    if ((stroke >> 24) != 0 && strokeW > 0.0f) {
        GpPen *p = NULL;
        if (GdipCreatePen1(stroke, strokeW, UnitPixel, &p) == 0 && p) {
            GdipDrawEllipse(g, p, cx - radius, cy - radius, radius * 2.0f, radius * 2.0f);
            GdipDeletePen(p);
        }
    }
}

/* Progressive vector checkmark (progress 0.0 .. 1.0) */
static void aa_checkmark(GpGraphics *g, float cx, float cy, float scale, float strokeW, ARGB color, float progress)
{
    GpPen *pen = NULL;
    float x0, y0, x1, y1, x2, y2;
    if (progress <= 0.02f) return;
    if (GdipCreatePen1(color, strokeW, UnitPixel, &pen) != 0 || !pen) return;
    GdipSetPenStartCap(pen, LineCapRound);
    GdipSetPenEndCap(pen, LineCapRound);
    x0 = cx - 4.2f * scale;
    y0 = cy + 0.3f * scale;
    x1 = cx - 1.1f * scale;
    y1 = cy + 3.4f * scale;
    x2 = cx + 4.6f * scale;
    y2 = cy - 3.0f * scale;
    if (progress < 0.42f) {
        float t = progress / 0.42f;
        GdipDrawLine(g, pen, x0, y0, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t);
    } else {
        float t = (progress - 0.42f) / 0.58f;
        if (t > 1.0f) t = 1.0f;
        GdipDrawLine(g, pen, x0, y0, x1, y1);
        GdipDrawLine(g, pen, x1, y1, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t);
    }
    GdipDeletePen(pen);
}

static void aa_feature_icon(GpGraphics *g, int kind, float cx, float cy, float s, ARGB color)
{
    GpPen *pen = NULL;
    if (GdipCreatePen1(color, 1.7f * s, UnitPixel, &pen) != 0 || !pen) return;
    GdipSetPenStartCap(pen, LineCapRound);
    GdipSetPenEndCap(pen, LineCapRound);
    if (kind == 0) {
        /* Modular layers diamond icon */
        GpPath *top = NULL;
        if (GdipCreatePath(FillModeAlternate, &top) == 0 && top) {
            GdipAddPathLine(top, cx, cy - 6.5f * s, cx + 7.0f * s, cy - 2.5f * s);
            GdipAddPathLine(top, cx + 7.0f * s, cy - 2.5f * s, cx, cy + 1.5f * s);
            GdipAddPathLine(top, cx, cy + 1.5f * s, cx - 7.0f * s, cy - 2.5f * s);
            GdipClosePathFigure(top);
            GdipDrawPath(g, pen, top);
            GdipDeletePath(top);
        }
        GdipDrawLine(g, pen, cx - 7.0f * s, cy + 1.8f * s, cx, cy + 5.6f * s);
        GdipDrawLine(g, pen, cx, cy + 5.6f * s, cx + 7.0f * s, cy + 1.8f * s);
    } else if (kind == 1) {
        /* Shield verification icon */
        GpPath *sh = NULL;
        if (GdipCreatePath(FillModeAlternate, &sh) == 0 && sh) {
            GdipAddPathLine(sh, cx, cy - 7.0f * s, cx + 6.2f * s, cy - 4.5f * s);
            GdipAddPathLine(sh, cx + 6.2f * s, cy - 4.5f * s, cx + 5.4f * s, cy + 1.8f * s);
            GdipAddPathLine(sh, cx + 5.4f * s, cy + 1.8f * s, cx, cy + 7.0f * s);
            GdipAddPathLine(sh, cx, cy + 7.0f * s, cx - 5.4f * s, cy + 1.8f * s);
            GdipAddPathLine(sh, cx - 5.4f * s, cy + 1.8f * s, cx - 6.2f * s, cy - 4.5f * s);
            GdipClosePathFigure(sh);
            GdipDrawPath(g, pen, sh);
            GdipDeletePath(sh);
        }
        aa_checkmark(g, cx, cy - 0.2f * s, 0.62f * s, 1.6f * s, color, 1.0f);
    } else {
        /* Safe atomic rollback / archive box icon */
        GpPath *box = create_round_path(cx - 6.2f * s, cy - 5.2f * s, 12.4f * s, 10.8f * s, 2.4f * s);
        if (box) {
            GdipDrawPath(g, pen, box);
            GdipDeletePath(box);
        }
        GdipDrawLine(g, pen, cx - 6.0f * s, cy - 1.4f * s, cx + 6.0f * s, cy - 1.4f * s);
        GdipDrawLine(g, pen, cx - 2.2f * s, cy + 2.0f * s, cx + 2.2f * s, cy + 2.0f * s);
    }
    GdipDeletePen(pen);
}

static void aa_folder_icon(GpGraphics *g, float cx, float cy, float s, ARGB color)
{
    GpPen *pen = NULL;
    GpPath *p = NULL;
    if (GdipCreatePen1(color, 1.6f * s, UnitPixel, &pen) != 0 || !pen) return;
    if (GdipCreatePath(FillModeAlternate, &p) == 0 && p) {
        GdipAddPathLine(p, cx - 6.5f * s, cy - 4.5f * s, cx - 1.5f * s, cy - 4.5f * s);
        GdipAddPathLine(p, cx - 1.5f * s, cy - 4.5f * s, cx + 0.2f * s, cy - 2.6f * s);
        GdipAddPathLine(p, cx + 0.2f * s, cy - 2.6f * s, cx + 6.5f * s, cy - 2.6f * s);
        GdipAddPathLine(p, cx + 6.5f * s, cy - 2.6f * s, cx + 6.5f * s, cy + 4.8f * s);
        GdipAddPathLine(p, cx + 6.5f * s, cy + 4.8f * s, cx - 6.5f * s, cy + 4.8f * s);
        GdipClosePathFigure(p);
        GdipDrawPath(g, pen, p);
        GdipDeletePath(p);
    }
    GdipDeletePen(pen);
}

static BOOL try_enable_dwm_rounded_corners(HWND window)
{
    typedef HRESULT(WINAPI *PfnDwmSetWindowAttribute)(HWND, DWORD, LPCVOID, DWORD);
    HMODULE dwm = LoadLibraryW(L"dwmapi.dll");
    BOOL ok = FALSE;
    if (dwm) {
        PfnDwmSetWindowAttribute fn = NULL;
        FARPROC raw = GetProcAddress(dwm, "DwmSetWindowAttribute");
        CopyMemory(&fn, &raw, sizeof(fn));
        if (fn) {
            DWORD pref = 2; /* DWMWCP_ROUND */
            if (SUCCEEDED(fn(window, 33 /* DWMWA_WINDOW_CORNER_PREFERENCE */, &pref, sizeof(pref))))
                ok = TRUE;
        }
        FreeLibrary(dwm);
    }
    return ok;
}

/* ============================================================================
   Welcome Mark Subclass (Kept for ABI Compatibility if Called)
   ============================================================================ */
static LRESULT CALLBACK mark_proc(HWND mark, UINT message, WPARAM wparam, LPARAM lparam,
                                 UINT_PTR id, DWORD_PTR data)
{
    if (message == WM_NCDESTROY) {
        RemoveWindowSubclass(mark, mark_proc, id);
        SendMessageW(mark, STM_SETICON, 0, 0);
        DestroyIcon((HICON)data);
    }
    return DefSubclassProc(mark, message, wparam, lparam);
}

#pragma comment(linker, "/EXPORT:ThemeWelcomeMark=_ThemeWelcomeMark@4")
BOOL WINAPI ThemeWelcomeMark(HWND mark)
{
    HICON icon;
    if (GetWindowThreadProcessId(mark, NULL) != GetCurrentThreadId()) return FALSE;
    icon = load_wizard_mark(dip(48, GetDpiForWindow(mark)));
    if (!icon) return FALSE;
    if (!SetWindowSubclass(mark, mark_proc, 0, (DWORD_PTR)icon)) {
        DestroyIcon(icon);
        return FALSE;
    }
    SendMessageW(mark, STM_SETICON, (WPARAM)icon, 0);
    return TRUE;
}

static BOOL focus_visible(HWND control)
{
    return GetFocus() == control && IsWindowEnabled(control) &&
           !(SendMessageW(control, WM_QUERYUISTATE, 0, 0) & UISF_HIDEFOCUS);
}

static void draw_focus_ring_aa(GpGraphics *g, RECT bounds, UINT dpi, float radiusDip)
{
    float pad = dipf(2.5f, dpi);
    aa_round_box(g, (float)bounds.left - pad, (float)bounds.top - pad,
                 (float)(bounds.right - bounds.left) + pad * 2.0f,
                 (float)(bounds.bottom - bounds.top) + pad * 2.0f,
                 dipf(radiusDip, dpi), 0, 0, COLORREF_TO_ARGB(210, colAccent), dipf(2.0f, dpi));
}

/* ============================================================================
   Double-Buffered Anti-Aliased Button & Choice Row Painter
   ============================================================================ */
static void draw_caption_glyph(GpGraphics *g, RECT rect, UINT dpi, ARGB color, UINT role, BOOL zoomed)
{
    float cx = (rect.left + rect.right) * 0.5f;
    float cy = (rect.top + rect.bottom) * 0.5f;
    float h = dipf(4.2f, dpi);
    GpPen *pen = NULL;
    if (GdipCreatePen1(color, dipf(1.35f, dpi), UnitPixel, &pen) != 0 || !pen) return;
    GdipSetPenStartCap(pen, LineCapRound);
    GdipSetPenEndCap(pen, LineCapRound);
    if (role == CaptionClose) {
        GdipDrawLine(g, pen, cx - h, cy - h, cx + h, cy + h);
        GdipDrawLine(g, pen, cx + h, cy - h, cx - h, cy + h);
    } else if (role == CaptionMinimize) {
        GdipDrawLine(g, pen, cx - h, cy + 0.5f, cx + h, cy + 0.5f);
    } else {
        GpPath *box;
        if (zoomed) {
            float o = dipf(1.8f, dpi);
            box = create_round_path(cx - h, cy - h + o, (h - o * 0.5f) * 2.0f, (h - o * 0.5f) * 2.0f, dipf(1.2f, dpi));
            if (box) {
                GdipDrawPath(g, pen, box);
                GdipDeletePath(box);
            }
            GdipDrawLine(g, pen, cx - h + o, cy - h, cx + h, cy - h);
            GdipDrawLine(g, pen, cx + h, cy - h, cx + h, cy + h - o);
        } else {
            box = create_round_path(cx - h, cy - h, h * 2.0f, h * 2.0f, dipf(1.4f, dpi));
            if (box) {
                GdipDrawPath(g, pen, box);
                GdipDeletePath(box);
            }
        }
    }
    GdipDeletePen(pen);
}

static void draw_button(const NMCUSTOMDRAW *draw, const ButtonAppearance *appearance)
{
    HWND button = draw->hdr.hwndFrom;
    HWND parent = GetParent(button);
    BOOL onRootFrame = (parent == GetAncestor(button, GA_ROOT));
    HDC targetDc = draw->hdc;
    RECT client = draw->rc;
    int w = client.right - client.left;
    int h = client.bottom - client.top;
    HDC memDc;
    HBITMAP memBmp, oldBmp;
    GpGraphics *g = NULL;
    UINT dpi = GetDpiForWindow(button);
    BOOL disabled = !IsWindowEnabled(button);
    BOOL pressed = !disabled && (SendMessageW(button, BM_GETSTATE, 0, 0) & BST_PUSHED) != 0;
    int hoverA = disabled ? 0 : (pressed ? 255 : appearance->hoverAlpha);
    DWORD_PTR paData = 0;
    BOOL insideWhiteCard = !onRootFrame && (appearance->role == Choice ||
        (parent && GetWindowSubclass(parent, page_backdrop_proc, 0, &paData) && paData &&
         ((const PageAppearance *)paData)->kind == PageDestination));
    COLORREF baseSurface = onRootFrame ? colCanvas : (insideWhiteCard ? colRaised : colPaper);
    HBRUSH bgBrush;
    WCHAR text[160];
    HFONT font;

    if (w <= 0 || h <= 0) return;
    ensure_gdiplus();
    memDc = CreateCompatibleDC(targetDc);
    if (!memDc) return;
    memBmp = CreateCompatibleBitmap(targetDc, w, h);
    if (!memBmp) {
        DeleteDC(memDc);
        return;
    }
    oldBmp = (HBITMAP)SelectObject(memDc, memBmp);

    {
        RECT local = {0, 0, w, h};
        bgBrush = CreateSolidBrush(baseSurface);
        if (bgBrush) {
            FillRect(memDc, &local, bgBrush);
            DeleteObject(bgBrush);
        }
    }

    if (GdipCreateFromHDC(memDc, &g) == 0 && g) {
        GdipSetSmoothingMode(g, SmoothingModeAntiAlias);

        if (appearance->role >= CaptionClose && appearance->role <= CaptionMaximize) {
            if (hoverA > 0) {
                COLORREF hoverCol = (appearance->role == CaptionClose) ? RGB(232, 72, 61) : RGB(222, 230, 227);
                aa_round_box(g, 0.5f, 0.5f, (float)w - 1.0f, (float)h - 1.0f, dipf(6.5f, dpi),
                             COLORREF_TO_ARGB((BYTE)hoverA, hoverCol), 0, 0, 0.0f);
            }
            {
                COLORREF glyphRgb = disabled ? colMuted :
                    (appearance->role == CaptionClose && hoverA > 140) ? RGB(255, 255, 255) : colInk;
                RECT local = {0, 0, w, h};
                draw_caption_glyph(g, local, dpi, COLORREF_TO_ARGB(255, glyphRgb), appearance->role, IsZoomed(parent));
            }
            GdipDeleteGraphics(g);
            BitBlt(targetDc, client.left, client.top, w, h, memDc, 0, 0, SRCCOPY);
            SelectObject(memDc, oldBmp);
            DeleteObject(memBmp);
            DeleteDC(memDc);
            return;
        }

        if (appearance->role == Choice) {
            float side = dipf(18.0f, dpi);
            float cx = dipf(16.0f, dpi) + side * 0.5f;
            float cy = (float)h * 0.5f;
            float checkT = (float)appearance->checkAlpha / 255.0f;
            RECT titleRc, descRc;
            WCHAR *sep;

            if (hoverA > 0) {
                aa_round_box(g, dipf(3.0f, dpi), dipf(2.0f, dpi), (float)w - dipf(6.0f, dpi), (float)h - dipf(4.0f, dpi),
                             dipf(8.0f, dpi), MAKE_ARGB((BYTE)(hoverA * 180 / 255), 234, 245, 241), 0, 0, 0.0f);
            }

            {
                COLORREF boxFill = blend_rgb(colRaised, colAccent, appearance->checkAlpha);
                COLORREF boxEdge = blend_rgb(RGB(178, 190, 187), colAccent, max(appearance->checkAlpha, hoverA / 2));
                aa_round_box(g, cx - side * 0.5f, cy - side * 0.5f, side, side, dipf(5.0f, dpi),
                             COLORREF_TO_ARGB(255, boxFill), 0, COLORREF_TO_ARGB(255, boxEdge), dipf(1.3f, dpi));
                if (checkT > 0.03f) {
                    aa_checkmark(g, cx, cy, dipf(0.88f, dpi), dipf(2.0f, dpi), MAKE_ARGB(255, 255, 255, 255), checkT);
                }
                if (focus_visible(button)) {
                    RECT cbRect = {(int)(cx - side * 0.5f), (int)(cy - side * 0.5f),
                                   (int)(cx + side * 0.5f), (int)(cy + side * 0.5f)};
                    draw_focus_ring_aa(g, cbRect, dpi, 6.5f);
                }
            }

            GdipDeleteGraphics(g);
            g = NULL;

            GetWindowTextW(button, text, ARRAYSIZE(text));
            font = (HFONT)SendMessageW(button, WM_GETFONT, 0, 0);
            if (font) SelectObject(memDc, font);
            SetBkMode(memDc, TRANSPARENT);

            sep = NULL;
            for (int i = 0; text[i]; ++i) {
                if (text[i] == L' ' && text[i + 1] == 0x2014 && text[i + 2] == L' ') {
                    text[i] = 0;
                    sep = text + i + 3;
                    break;
                }
            }

            SetRect(&titleRc, dip(46, dpi), 0, sep ? dip(230, dpi) : (w - dip(14, dpi)), h);
            SetTextColor(memDc, colInk);
            DrawTextW(memDc, text, -1, &titleRc, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
            if (sep) {
                SetRect(&descRc, dip(234, dpi), 0, w - dip(16, dpi), h);
                SetTextColor(memDc, colMuted);
                DrawTextW(memDc, sep, -1, &descRc, DT_RIGHT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
            }

            BitBlt(targetDc, client.left, client.top, w, h, memDc, 0, 0, SRCCOPY);
            SelectObject(memDc, oldBmp);
            DeleteObject(memBmp);
            DeleteDC(memDc);
            return;
        }

        /* Primary / PrimaryArrow / Secondary Action Pill Buttons */
        {
            float pad = dipf(2.5f, dpi);
            float yOff = pressed ? dipf(0.8f, dpi) : 0.0f;
            float rad = dipf(9.0f, dpi);
            BOOL isPrim = (appearance->role == Primary || appearance->role == PrimaryArrow);
            if (!disabled && focus_visible(button)) {
                aa_round_box(g, dipf(0.75f, dpi), dipf(0.75f, dpi), (float)w - dipf(1.5f, dpi), (float)h - dipf(1.5f, dpi),
                             rad + dipf(1.6f, dpi), 0, 0, MAKE_ARGB(195, 15, 118, 106), dipf(1.5f, dpi));
            }
            if (disabled) {
                aa_round_box(g, pad, pad, (float)w - pad * 2.0f, (float)h - pad * 2.0f, rad,
                             MAKE_ARGB(255, 234, 235, 230), 0, MAKE_ARGB(255, 214, 218, 215), dipf(1.0f, dpi));
            } else if (isPrim) {
                COLORREF topC = blend_rgb(colAccentTop, colAccent, hoverA);
                COLORREF botC = blend_rgb(colAccent, colAccentDark, hoverA);
                aa_round_box(g, pad, pad + yOff, (float)w - pad * 2.0f, (float)h - pad * 2.0f - yOff, rad,
                             COLORREF_TO_ARGB(255, topC), COLORREF_TO_ARGB(255, botC),
                             COLORREF_TO_ARGB(255, botC), dipf(1.0f, dpi));
            } else {
                COLORREF fillC = blend_rgb(colRaised, colWash, hoverA * 180 / 255);
                COLORREF edgeC = blend_rgb(RGB(203, 211, 208), colAccent, hoverA);
                aa_round_box(g, pad, pad + yOff, (float)w - pad * 2.0f, (float)h - pad * 2.0f - yOff, rad,
                             COLORREF_TO_ARGB(255, fillC), 0, COLORREF_TO_ARGB(255, edgeC), dipf(1.1f, dpi));
            }

            /* Animated gliding vector arrow on PrimaryArrow CTA */
            if (!disabled && appearance->role == PrimaryArrow) {
                GpPen *ap = NULL;
                float shift = dipf(2.8f, dpi) * ((float)hoverA / 255.0f);
                float ax = (float)w - dipf(22.0f, dpi) + shift;
                float ay = (float)h * 0.5f + yOff;
                float as = dipf(3.8f, dpi);
                if (GdipCreatePen1(MAKE_ARGB(245, 255, 255, 255), dipf(1.65f, dpi), UnitPixel, &ap) == 0 && ap) {
                    GdipSetPenStartCap(ap, LineCapRound);
                    GdipSetPenEndCap(ap, LineCapRound);
                    GdipDrawLine(g, ap, ax - as * 1.3f, ay, ax + as * 0.8f, ay);
                    GdipDrawLine(g, ap, ax + as * 0.05f, ay - as * 0.9f, ax + as * 0.9f, ay);
                    GdipDrawLine(g, ap, ax + as * 0.05f, ay + as * 0.9f, ax + as * 0.9f, ay);
                    GdipDeletePen(ap);
                }
            }
            GdipDeleteGraphics(g);
            g = NULL;
        }
    }

    font = (HFONT)SendMessageW(button, WM_GETFONT, 0, 0);
    if (font) SelectObject(memDc, font);
    SetBkMode(memDc, TRANSPARENT);
    {
        BOOL isPrim = (appearance->role == Primary || appearance->role == PrimaryArrow);
        COLORREF fg = disabled ? colMuted : isPrim ? RGB(255, 255, 255) : blend_rgb(colInk, colAccentDark, hoverA);
        RECT textRc = {dip(6, dpi), pressed ? dip(1, dpi) : 0,
                       w - dip(appearance->role == PrimaryArrow ? 22 : 6, dpi), h};
        SetTextColor(memDc, fg);
        GetWindowTextW(button, text, ARRAYSIZE(text));
        DrawTextW(memDc, text, -1, &textRc, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
    }

    BitBlt(targetDc, client.left, client.top, w, h, memDc, 0, 0, SRCCOPY);
    SelectObject(memDc, oldBmp);
    DeleteObject(memBmp);
    DeleteDC(memDc);
}

static RECT child_bounds(HWND parent, HWND child)
{
    RECT rect;
    GetWindowRect(child, &rect);
    MapWindowPoints(HWND_DESKTOP, parent, (POINT *)&rect, 2);
    return rect;
}

static void redraw_focus_margin(HWND control)
{
    HWND parent = GetParent(control);
    RECT rect;
    UINT dpi;
    if (!parent) return;
    rect = child_bounds(parent, control);
    dpi = GetDpiForWindow(control);
    InflateRect(&rect, dip(5, dpi), dip(5, dpi));
    InvalidateRect(parent, &rect, TRUE);
}

static void draw_parent_focus(HWND parent, HDC dc)
{
    HWND control = GetFocus();
    GpGraphics *g = NULL;
    if (!control || GetParent(control) != parent || !focus_visible(control) || high_contrast()) return;
    if (GetWindowSubclass(control, path_proc, 0, NULL)) {
        ensure_gdiplus();
        if (GdipCreateFromHDC(dc, &g) == 0 && g) {
            GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
            draw_focus_ring_aa(g, child_bounds(parent, control), GetDpiForWindow(control), 10.0f);
            GdipDeleteGraphics(g);
        }
    }
}

static LRESULT CALLBACK parent_proc(HWND window, UINT message, WPARAM wparam, LPARAM lparam,
                                    UINT_PTR id, DWORD_PTR data)
{
    if (message == WM_NOTIFY && lparam) {
        const NMHDR *notification = (const NMHDR *)lparam;
        DWORD_PTR appearance;
        if (notification->code == (UINT)NM_CUSTOMDRAW &&
            GetWindowSubclass(notification->hwndFrom, button_proc, 0, &appearance)) {
            const NMCUSTOMDRAW *draw = (const NMCUSTOMDRAW *)notification;
            if (draw->dwDrawStage == CDDS_PREPAINT) {
                if (high_contrast()) return CDRF_DODEFAULT;
                draw_button(draw, (const ButtonAppearance *)appearance);
                return CDRF_SKIPDEFAULT;
            }
        }
    } else if (message == WM_ERASEBKGND || message == WM_PRINTCLIENT) {
        LRESULT result = DefSubclassProc(window, message, wparam, lparam);
        draw_parent_focus(window, (HDC)wparam);
        return result;
    } else if (message == WM_NCDESTROY) {
        HWND tooltip = (HWND)data;
        RemoveWindowSubclass(window, parent_proc, id);
        if (IsWindow(tooltip)) DestroyWindow(tooltip);
    }
    return DefSubclassProc(window, message, wparam, lparam);
}

static BOOL watch_parent(HWND parent, DWORD_PTR *data)
{
    HWND tooltip;
    if (!parent) return FALSE;
    if (GetWindowSubclass(parent, parent_proc, 0, data)) return TRUE;
    tooltip = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, TOOLTIPS_CLASSW, NULL,
        WS_POPUP | TTS_NOPREFIX | TTS_ALWAYSTIP, CW_USEDEFAULT, CW_USEDEFAULT,
        CW_USEDEFAULT, CW_USEDEFAULT, parent, NULL, NULL, NULL);
    if (!SetWindowSubclass(parent, parent_proc, 0, (DWORD_PTR)tooltip)) {
        if (tooltip) DestroyWindow(tooltip);
        return FALSE;
    }
    *data = (DWORD_PTR)tooltip;
    return TRUE;
}

static TOOLINFOW tool(HWND control, LPWSTR text)
{
    TOOLINFOW info = {0};
    info.cbSize = sizeof(info);
    info.uFlags = TTF_IDISHWND | TTF_SUBCLASS;
    info.hwnd = GetParent(control);
    info.uId = (UINT_PTR)control;
    info.lpszText = text;
    return info;
}

static void start_button_anim(HWND button, ButtonAppearance *appearance)
{
    if (!animations_enabled()) {
        appearance->hoverAlpha = appearance->hover ? 255 : 0;
        appearance->checkAlpha = (SendMessageW(button, BM_GETCHECK, 0, 0) == BST_CHECKED) ? 255 : 0;
        InvalidateRect(button, NULL, FALSE);
        return;
    }
    if (!appearance->timerRunning) {
        appearance->timerRunning = SetTimer(button, TimerButtonAnim, 15, NULL) != 0;
    }
}

static LRESULT CALLBACK button_proc(HWND button, UINT message, WPARAM wparam, LPARAM lparam,
                                    UINT_PTR id, DWORD_PTR data)
{
    ButtonAppearance *appearance = (ButtonAppearance *)data;
    if (message == WM_MOUSEMOVE && !appearance->hover && IsWindowEnabled(button)) {
        TRACKMOUSEEVENT track = {sizeof(track), TME_LEAVE, button, 0};
        appearance->hover = TrackMouseEvent(&track);
        start_button_anim(button, appearance);
    } else if (message == WM_MOUSELEAVE || (message == WM_ENABLE && !wparam) ||
               (message == WM_SHOWWINDOW && !wparam)) {
        appearance->hover = FALSE;
        start_button_anim(button, appearance);
    } else if (message == BM_SETCHECK || message == WM_LBUTTONUP ||
               (message == WM_KEYUP && wparam == VK_SPACE)) {
        LRESULT res = DefSubclassProc(button, message, wparam, lparam);
        if (appearance->role == Choice) start_button_anim(button, appearance);
        else InvalidateRect(button, NULL, FALSE);
        return res;
    } else if (message == WM_TIMER && wparam == TimerButtonAnim) {
        int targetHover = (appearance->hover && IsWindowEnabled(button)) ? 255 : 0;
        int targetCheck = (appearance->role == Choice && SendMessageW(button, BM_GETCHECK, 0, 0) == BST_CHECKED) ? 255 : 0;
        BOOL moving = FALSE;

        if (appearance->hoverAlpha != targetHover) {
            int step = targetHover > appearance->hoverAlpha ? 52 : -42;
            appearance->hoverAlpha += step;
            if ((step > 0 && appearance->hoverAlpha > targetHover) || (step < 0 && appearance->hoverAlpha < targetHover))
                appearance->hoverAlpha = targetHover;
            moving = TRUE;
        }
        if (appearance->role == Choice && appearance->checkAlpha != targetCheck) {
            int step = targetCheck > appearance->checkAlpha ? 44 : -56;
            appearance->checkAlpha += step;
            if ((step > 0 && appearance->checkAlpha > targetCheck) || (step < 0 && appearance->checkAlpha < targetCheck))
                appearance->checkAlpha = targetCheck;
            moving = TRUE;
        }
        InvalidateRect(button, NULL, FALSE);
        if (!moving) {
            KillTimer(button, TimerButtonAnim);
            appearance->timerRunning = FALSE;
        }
        return 0;
    } else if (message == WM_SETFOCUS || message == WM_KILLFOCUS || message == WM_UPDATEUISTATE) {
        InvalidateRect(button, NULL, FALSE);
    } else if (message == WM_NCDESTROY) {
        TOOLINFOW info = tool(button, NULL);
        if (appearance->timerRunning) KillTimer(button, TimerButtonAnim);
        RemoveWindowSubclass(button, button_proc, id);
        if (IsWindow(appearance->tooltip))
            SendMessageW(appearance->tooltip, TTM_DELTOOLW, 0, (LPARAM)&info);
        HeapFree(GetProcessHeap(), 0, appearance);
    }
    return DefSubclassProc(button, message, wparam, lparam);
}

#pragma comment(linker, "/EXPORT:ThemeControl=_ThemeControl@12")
BOOL WINAPI ThemeControl(HWND button, UINT role, LPCWSTR tooltipText)
{
    HWND parent;
    DWORD_PTR parentData, buttonData;
    ButtonAppearance *appearance;
    TOOLINFOW info;
    if (role > PrimaryArrow || GetWindowThreadProcessId(button, NULL) != GetCurrentThreadId())
        return FALSE;
    ensure_gdiplus();
    parent = GetParent(button);
    if (!parent) return FALSE;
    if (GetWindowSubclass(button, button_proc, 0, &buttonData)) {
        appearance = (ButtonAppearance *)buttonData;
        appearance->role = role;
        appearance->checkAlpha = (role == Choice && SendMessageW(button, BM_GETCHECK, 0, 0) == BST_CHECKED) ? 255 : 0;
        lstrcpynW(appearance->tip, tooltipText, ARRAYSIZE(appearance->tip));
        info = tool(button, appearance->tip);
        if (appearance->tooltip)
            SendMessageW(appearance->tooltip, TTM_UPDATETIPTEXTW, 0, (LPARAM)&info);
        InvalidateRect(button, NULL, FALSE);
        return TRUE;
    }

    if (!watch_parent(parent, &parentData)) return FALSE;
    appearance = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(*appearance));
    if (!appearance) return FALSE;
    appearance->role = role;
    appearance->tooltip = (HWND)parentData;
    appearance->checkAlpha = (role == Choice && SendMessageW(button, BM_GETCHECK, 0, 0) == BST_CHECKED) ? 255 : 0;
    lstrcpynW(appearance->tip, tooltipText, ARRAYSIZE(appearance->tip));
    if (!SetWindowSubclass(button, button_proc, 0, (DWORD_PTR)appearance)) {
        HeapFree(GetProcessHeap(), 0, appearance);
        return FALSE;
    }
    info = tool(button, appearance->tip);
    if (appearance->tooltip)
        SendMessageW(appearance->tooltip, TTM_ADDTOOLW, 0, (LPARAM)&info);
    InvalidateRect(button, NULL, FALSE);
    return TRUE;
}

/* ============================================================================
   Studio Island Page Backdrop & Micro-Animations (Pages 1..4)
   ============================================================================ */
static int notice_lines(HDC dc, WCHAR *text, RECT bounds, int lineHeight, BOOL measure);

static void parse_fail_meta(LPCWSTR metaText, WCHAR *outTitle, int titleCap, WCHAR *outDetail, int detailCap)
{
    int i = 0, ti = 0;
    outTitle[0] = 0;
    outDetail[0] = 0;
    if (!metaText) return;
    while (metaText[i] && metaText[i] != L'\t') {
        if (ti < titleCap - 1) outTitle[ti++] = metaText[i];
        i++;
    }
    outTitle[ti] = 0;
    if (metaText[i] == L'\t') i++;
    lstrcpynW(outDetail, metaText + i, detailCap);
}

static void compute_disk_space_label(LPCWSTR instDir, WCHAR *outBuf, int outLen, BOOL *plenty)
{
    WCHAR root[8] = {0};
    ULARGE_INTEGER avail = {0}, total = {0};
    *plenty = TRUE;
    outBuf[0] = 0;
    if (!instDir || !instDir[0]) return;
    if (instDir[1] == L':') {
        root[0] = (instDir[0] >= L'a' && instDir[0] <= L'z') ? (WCHAR)(instDir[0] - 32) : instDir[0];
        root[1] = L':';
        root[2] = L'\\';
        root[3] = 0;
        if (GetDiskFreeSpaceExW(root, &avail, &total, NULL)) {
            ULONGLONG mb = avail.QuadPart / (1024ULL * 1024ULL);
            *plenty = mb >= 600ULL;
            if (mb >= 1024ULL) {
                ULONGLONG gb10 = (avail.QuadPart * 10ULL) / (1024ULL * 1024ULL * 1024ULL);
                wsprintfW(outBuf, L"%c: 盘可用 %I64u.%I64u GB · %s",
                          root[0], gb10 / 10ULL, gb10 % 10ULL, *plenty ? L"空间充足" : L"空间偏紧");
            } else {
                wsprintfW(outBuf, L"%c: 盘可用 %I64u MB · %s",
                          root[0], mb, *plenty ? L"空间可用" : L"空间不足");
            }
            outBuf[outLen - 1] = 0;
        }
    }
}

static void paint_page_backdrop(HWND page, HDC targetDc, const PageAppearance *pa)
{
    RECT bounds;
    int w, h;
    HDC memDc;
    HBITMAP memBmp, oldBmp;
    GpGraphics *g = NULL;
    UINT dpi = pa->dpi;
    float t = animations_enabled() ? ease_out_cubic((float)pa->enterStep / 14.0f) : 1.0f;
    float rise = dipf(9.0f, dpi) * (1.0f - t);
    BYTE fadeA = (BYTE)(85 + (int)(170.0f * t));

    if (!GetClientRect(page, &bounds)) return;
    w = bounds.right - bounds.left;
    h = bounds.bottom - bounds.top;
    if (w <= 0 || h <= 0) return;

    ensure_gdiplus();
    memDc = CreateCompatibleDC(targetDc);
    if (!memDc) return;
    memBmp = CreateCompatibleBitmap(targetDc, w, h);
    if (!memBmp) {
        DeleteDC(memDc);
        return;
    }
    oldBmp = (HBITMAP)SelectObject(memDc, memBmp);

    {
        HBRUSH bg = CreateSolidBrush(colPaper);
        if (bg) {
            FillRect(memDc, &bounds, bg);
            DeleteObject(bg);
        }
    }

    if (GdipCreateFromHDC(memDc, &g) == 0 && g) {
        GdipSetSmoothingMode(g, SmoothingModeAntiAlias);

        if (pa->kind == PageWelcome) {
            /* 1. Breathing Jade Halo Brand Orb */
            float cx = dipf(62.0f, dpi);
            float cy = dipf(54.0f, dpi) + rise * 0.6f;
            float phase = (float)pa->breathTick * 0.09f;
            float pulse = 0.5f + 0.5f * sinf(phase);
            float outerR = dipf(35.0f + 3.2f * pulse, dpi);
            BYTE auraAlpha = (BYTE)(36.0f + 38.0f * pulse);

            aa_circle(g, cx, cy, outerR, MAKE_ARGB(auraAlpha, 15, 118, 106), 0, 0.0f);
            aa_circle(g, cx, cy, dipf(30.0f, dpi), COLORREF_TO_ARGB(fadeA, colWash),
                      MAKE_ARGB((BYTE)(fadeA * 90 / 255), 15, 118, 106), dipf(1.0f, dpi));
            aa_circle(g, cx, cy, dipf(24.0f, dpi), COLORREF_TO_ARGB(255, colRaised),
                      COLORREF_TO_ARGB(180, colEdge), dipf(1.0f, dpi));

            /* Eyebrow Pill next to Orb */
            aa_round_box(g, dipf(112.0f, dpi), dipf(22.0f, dpi) + rise * 0.5f,
                         dipf(224.0f, dpi), dipf(22.0f, dpi), dipf(11.0f, dpi),
                         COLORREF_TO_ARGB(fadeA, colWash), 0,
                         MAKE_ARGB((BYTE)(fadeA * 70 / 255), 15, 118, 106), dipf(1.0f, dpi));

            /* 3 Interactive Studio Feature Cards */
            {
                static const LPCWSTR titles[3] = {L"纯粹极简内核", L"Ed25519 签名隔离", L"原子升级与回退"};
                static const LPCWSTR bodies[3] = {
                    L"零冗余空壳极速启动，插件与皮肤市场完全解耦、按需装配。",
                    L"内置国内外多源镜像自动容灾，所有扩展包均经公私钥强验签。",
                    L"升级自动备份上一可用版本，既有工作区、配置与数据完整保留。"
                };
                for (int i = 0; i < 3; ++i) {
                    float cardShift = rise * (1.0f + (float)i * 0.25f);
                    float cx0 = dipf(26.0f + (float)i * 196.0f, dpi);
                    float cy0 = dipf(148.0f, dpi) + cardShift;
                    float cw = dipf(186.0f, dpi);
                    float ch = dipf(144.0f, dpi);
                    BOOL hot = (pa->hoveredCard == i);
                    COLORREF edgeCol = hot ? blend_rgb(colEdge, colAccent, 145) : colEdge;
                    COLORREF iconBg = hot ? blend_rgb(colWash, colAccent, 45) : colWash;

                    aa_round_box(g, cx0, cy0, cw, ch, dipf(12.0f, dpi),
                                 COLORREF_TO_ARGB(fadeA, colRaised), 0,
                                 COLORREF_TO_ARGB(fadeA, edgeCol), dipf(hot ? 1.35f : 1.0f, dpi));
                    aa_round_box(g, cx0 + dipf(14.0f, dpi), cy0 + dipf(14.0f, dpi),
                                 dipf(32.0f, dpi), dipf(32.0f, dpi), dipf(9.0f, dpi),
                                 COLORREF_TO_ARGB(fadeA, iconBg), 0, 0, 0.0f);
                    aa_feature_icon(g, i, cx0 + dipf(30.0f, dpi), cy0 + dipf(30.0f, dpi),
                                    dipf(1.0f, dpi), COLORREF_TO_ARGB(fadeA, colAccent));
                }

                GdipDeleteGraphics(g);
                g = NULL;

                if (pa->heroIcon) {
                    int iconSz = dip(38, dpi);
                    DrawIconEx(memDc, dip(62, dpi) - iconSz / 2, (int)(dipf(54.0f, dpi) + rise * 0.6f) - iconSz / 2,
                               pa->heroIcon, iconSz, iconSz, 0, NULL, DI_NORMAL);
                }
                SetBkMode(memDc, TRANSPARENT);
                if (pa->badgeFont) {
                    RECT pillRc = {dip(112, dpi), (int)(dipf(22.0f, dpi) + rise * 0.5f),
                                   dip(336, dpi), (int)(dipf(44.0f, dpi) + rise * 0.5f)};
                    SelectObject(memDc, pa->badgeFont);
                    SetTextColor(memDc, colAccent);
                    DrawTextW(memDc, L"MODULAR AGENT OS  ·  WIN64", -1, &pillRc,
                              DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
                }
                if (pa->headingFont) {
                    RECT hRc = {dip(112, dpi), (int)(dipf(49.0f, dpi) + rise * 0.6f),
                                dip(604, dpi), (int)(dipf(84.0f, dpi) + rise * 0.6f)};
                    SelectObject(memDc, pa->headingFont);
                    SetTextColor(memDc, blend_rgb(colPaper, colInk, fadeA));
                    DrawTextW(memDc, L"欢迎安装 十七°OS", -1, &hRc, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
                }
                if (pa->subtitleFont) {
                    RECT sRc = {dip(28, dpi), (int)(dipf(104.0f, dpi) + rise * 0.8f),
                                dip(606, dpi), (int)(dipf(130.0f, dpi) + rise * 0.8f)};
                    SelectObject(memDc, pa->subtitleFont);
                    SetTextColor(memDc, blend_rgb(colPaper, colInkSoft, fadeA));
                    DrawTextW(memDc, L"面向专业化 Agent 的模块化桌面系统，按需装配插件与主题，构建专属工作台。", -1, &sRc,
                              DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
                }
                for (int i = 0; i < 3; ++i) {
                    int yShift = (int)(rise * (1.0f + (float)i * 0.25f));
                    int left = dip(26 + i * 196, dpi) + dip(14, dpi);
                    int right = dip(26 + i * 196 + 186, dpi) - dip(14, dpi);
                    RECT tr = {left, dip(148 + 56, dpi) + yShift, right, dip(148 + 78, dpi) + yShift};
                    RECT br = {left, dip(148 + 82, dpi) + yShift, right, dip(148 + 136, dpi) + yShift};
                    if (pa->cardTitleFont) SelectObject(memDc, pa->cardTitleFont);
                    SetTextColor(memDc, colInk);
                    DrawTextW(memDc, titles[i], -1, &tr, DT_LEFT | DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX);
                    if (pa->cardBodyFont) SelectObject(memDc, pa->cardBodyFont);
                    SetTextColor(memDc, colInkSoft);
                    DrawTextW(memDc, bodies[i], -1, &br, DT_LEFT | DT_WORDBREAK | DT_NOPREFIX);
                }
            }
        } else if (pa->kind == PageDestination) {
            /* Dual Elevated Cards: 1. Program Install Directory  2. Data & Plugin Storage Directory */
            aa_round_box(g, dipf(26.0f, dpi), dipf(84.0f, dpi) + rise,
                         dipf(580.0f, dpi), dipf(100.0f, dpi), dipf(12.0f, dpi),
                         COLORREF_TO_ARGB(fadeA, colRaised), 0,
                         COLORREF_TO_ARGB(fadeA, colEdge), dipf(1.0f, dpi));
            aa_round_box(g, dipf(42.0f, dpi), dipf(97.0f, dpi) + rise,
                         dipf(24.0f, dpi), dipf(24.0f, dpi), dipf(7.0f, dpi),
                         COLORREF_TO_ARGB(fadeA, colWash), 0, 0, 0.0f);
            aa_folder_icon(g, dipf(54.0f, dpi), dipf(109.0f, dpi) + rise, dipf(0.90f, dpi),
                           COLORREF_TO_ARGB(fadeA, colAccent));

            if (pa->diskInfo[0]) {
                COLORREF pillBg = pa->diskPlenty ? colWash : colDangerBg;
                COLORREF pillBorder = pa->diskPlenty ? colAccent : colDangerInk;
                aa_round_box(g, dipf(364.0f, dpi), dipf(97.0f, dpi) + rise,
                             dipf(224.0f, dpi), dipf(24.0f, dpi), dipf(12.0f, dpi),
                             COLORREF_TO_ARGB(fadeA, pillBg), 0,
                             COLORREF_TO_ARGB(70, pillBorder), dipf(1.0f, dpi));
            }

            aa_round_box(g, dipf(26.0f, dpi), dipf(194.0f, dpi) + rise * 1.15f,
                         dipf(580.0f, dpi), dipf(100.0f, dpi), dipf(12.0f, dpi),
                         COLORREF_TO_ARGB(fadeA, colRaised), 0,
                         COLORREF_TO_ARGB(fadeA, colEdge), dipf(1.0f, dpi));
            aa_round_box(g, dipf(42.0f, dpi), dipf(207.0f, dpi) + rise * 1.15f,
                         dipf(24.0f, dpi), dipf(24.0f, dpi), dipf(7.0f, dpi),
                         COLORREF_TO_ARGB(fadeA, colWash), 0, 0, 0.0f);
            aa_feature_icon(g, 2, dipf(54.0f, dpi), dipf(219.0f, dpi) + rise * 1.15f, dipf(0.88f, dpi),
                            COLORREF_TO_ARGB(fadeA, colAccent));
            aa_round_box(g, dipf(382.0f, dpi), dipf(207.0f, dpi) + rise * 1.15f,
                         dipf(206.0f, dpi), dipf(24.0f, dpi), dipf(12.0f, dpi),
                         COLORREF_TO_ARGB(fadeA, colWash), 0,
                         COLORREF_TO_ARGB(70, colAccent), dipf(1.0f, dpi));

            GdipDeleteGraphics(g);
            g = NULL;

            SetBkMode(memDc, TRANSPARENT);
            if (pa->headingFont) {
                RECT hRc = {dip(28, dpi), (int)(dipf(15.0f, dpi) + rise * 0.5f),
                            dip(604, dpi), (int)(dipf(47.0f, dpi) + rise * 0.5f)};
                SelectObject(memDc, pa->headingFont);
                SetTextColor(memDc, blend_rgb(colPaper, colInk, fadeA));
                DrawTextW(memDc, L"选择安装与数据存储位置", -1, &hRc, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            }
            if (pa->subtitleFont) {
                RECT sRc = {dip(28, dpi), (int)(dipf(50.0f, dpi) + rise * 0.7f),
                            dip(606, dpi), (int)(dipf(74.0f, dpi) + rise * 0.7f)};
                SelectObject(memDc, pa->subtitleFont);
                SetTextColor(memDc, blend_rgb(colPaper, colInkSoft, fadeA));
                DrawTextW(memDc, L"安装至非系统盘时，插件与本地数据默认自动存放在同盘独立目录，不占用 C 盘空间。", -1, &sRc,
                          DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            }
            if (pa->cardTitleFont) {
                RECT lbl1 = {dip(74, dpi), (int)(dipf(96.0f, dpi) + rise), dip(356, dpi), (int)(dipf(122.0f, dpi) + rise)};
                RECT lbl2 = {dip(74, dpi), (int)(dipf(206.0f, dpi) + rise * 1.15f), dip(376, dpi), (int)(dipf(232.0f, dpi) + rise * 1.15f)};
                SelectObject(memDc, pa->cardTitleFont);
                SetTextColor(memDc, colInk);
                DrawTextW(memDc, L"程序安装目录（约 380 MB）", -1, &lbl1, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
                DrawTextW(memDc, L"数据与插件存储目录", -1, &lbl2, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            }
            if (pa->badgeFont) {
                RECT drc2 = {dip(386, dpi), (int)(dipf(207.0f, dpi) + rise * 1.15f), dip(584, dpi), (int)(dipf(231.0f, dpi) + rise * 1.15f)};
                SelectObject(memDc, pa->badgeFont);
                if (pa->diskInfo[0]) {
                    RECT drc = {dip(368, dpi), (int)(dipf(97.0f, dpi) + rise), dip(584, dpi), (int)(dipf(121.0f, dpi) + rise)};
                    SetTextColor(memDc, pa->diskPlenty ? colAccent : colDangerInk);
                    DrawTextW(memDc, pa->diskInfo, -1, &drc, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
                }
                SetTextColor(memDc, colAccent);
                DrawTextW(memDc, L"独立目录 · 升级与卸载不删数据", -1, &drc2, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            }
        } else if (pa->kind == PageInstalling) {
            /* Elevated Progress Card + 3-Phase Timeline */
            aa_round_box(g, dipf(26.0f, dpi), dipf(100.0f, dpi) + rise,
                         dipf(580.0f, dpi), dipf(168.0f, dpi), dipf(12.0f, dpi),
                         COLORREF_TO_ARGB(fadeA, colRaised), 0,
                         COLORREF_TO_ARGB(fadeA, colEdge), dipf(1.0f, dpi));
            {
                GpPen *divPen = NULL;
                if (GdipCreatePen1(COLORREF_TO_ARGB(fadeA, colEdgeSoft), dipf(1.0f, dpi), UnitPixel, &divPen) == 0 && divPen) {
                    GdipDrawLine(g, divPen, dipf(46.0f, dpi), dipf(204.0f, dpi) + rise,
                                 dipf(586.0f, dpi), dipf(204.0f, dpi) + rise);
                    GdipDeletePen(divPen);
                }
            }
            GdipDeleteGraphics(g);
            g = NULL;

            if (pa->cardBodyFont) {
                RECT ph = {dip(46, dpi), (int)(dipf(216.0f, dpi) + rise), dip(586, dpi), (int)(dipf(252.0f, dpi) + rise)};
                SetBkMode(memDc, TRANSPARENT);
                SelectObject(memDc, pa->cardBodyFont);
                SetTextColor(memDc, colMuted);
                DrawTextW(memDc, L"1. 环境与路径核验      ·      2. 展开签名核心运行库      ·      3. 原子提交与入口登记",
                          -1, &ph, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            }
        } else if (pa->kind == PageCompleteOk) {
            /* Celebration Radial Ripple + Progressive Checkmark + Grouped Settings Card */
            float cx = dipf(44.0f, dpi);
            float cy = dipf(37.0f, dpi);
            float rippleT = animations_enabled() ? ((float)pa->enterStep / 14.0f) : 1.0f;

            if (rippleT < 1.0f) {
                float ripR = dipf(16.0f + 16.0f * rippleT, dpi);
                BYTE ripA = (BYTE)((1.0f - rippleT) * 140.0f);
                aa_circle(g, cx, cy, ripR, 0, MAKE_ARGB(ripA, 15, 118, 106), dipf(2.0f, dpi));
            }
            aa_circle(g, cx, cy, dipf(16.0f, dpi), COLORREF_TO_ARGB(255, colAccent), 0, 0.0f);
            aa_checkmark(g, cx, cy, dipf(1.05f, dpi), dipf(2.2f, dpi), MAKE_ARGB(255, 255, 255, 255), t);

            /* Grouped Elevated Options Card */
            aa_round_box(g, dipf(26.0f, dpi), dipf(94.0f, dpi) + rise,
                         dipf(580.0f, dpi), dipf(154.0f, dpi), dipf(12.0f, dpi),
                         COLORREF_TO_ARGB(255, colRaised), 0,
                         COLORREF_TO_ARGB(255, colEdge), dipf(1.0f, dpi));
            {
                GpPen *divPen = NULL;
                if (GdipCreatePen1(COLORREF_TO_ARGB(255, colEdgeSoft), dipf(1.0f, dpi), UnitPixel, &divPen) == 0 && divPen) {
                    GdipDrawLine(g, divPen, dipf(44.0f, dpi), dipf(145.0f, dpi) + rise,
                                 dipf(588.0f, dpi), dipf(145.0f, dpi) + rise);
                    GdipDrawLine(g, divPen, dipf(44.0f, dpi), dipf(196.0f, dpi) + rise,
                                 dipf(588.0f, dpi), dipf(196.0f, dpi) + rise);
                    GdipDeletePen(divPen);
                }
            }
            GdipDeleteGraphics(g);
            g = NULL;

            SetBkMode(memDc, TRANSPARENT);
            if (pa->headingFont) {
                RECT hRc = {dip(70, dpi), (int)(dipf(20.0f, dpi) + rise * 0.4f),
                            dip(604, dpi), (int)(dipf(54.0f, dpi) + rise * 0.4f)};
                SelectObject(memDc, pa->headingFont);
                SetTextColor(memDc, colInk);
                DrawTextW(memDc, L"十七°OS 安装完成", -1, &hRc, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            }
            if (pa->subtitleFont) {
                RECT sRc = {dip(28, dpi), (int)(dipf(58.0f, dpi) + rise * 0.6f),
                            dip(606, dpi), (int)(dipf(84.0f, dpi) + rise * 0.6f)};
                SelectObject(memDc, pa->subtitleFont);
                SetTextColor(memDc, colInkSoft);
                DrawTextW(memDc, L"核心工作台已部署就绪。确认下方快捷入口后点击「完成」即可开始使用。", -1, &sRc,
                          DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            }
        } else if (pa->kind == PageCompleteFail) {
            /* Coral Alert Circle + Exclamation Mark + Elevated Error Notice Card */
            float cx = dipf(44.0f, dpi);
            float cy = dipf(37.0f, dpi);
            GpPen *exPen = NULL;
            aa_circle(g, cx, cy, dipf(16.0f, dpi), COLORREF_TO_ARGB(255, colDangerInk), 0, 0.0f);
            if (GdipCreatePen1(MAKE_ARGB(255, 255, 255, 255), dipf(2.3f, dpi), UnitPixel, &exPen) == 0 && exPen) {
                GdipSetPenStartCap(exPen, LineCapRound);
                GdipSetPenEndCap(exPen, LineCapRound);
                GdipDrawLine(g, exPen, cx, cy - dipf(6.2f, dpi), cx, cy + dipf(1.4f, dpi));
                GdipDeletePen(exPen);
            }
            aa_circle(g, cx, cy + dipf(6.0f, dpi), dipf(1.45f, dpi), MAKE_ARGB(255, 255, 255, 255), 0, 0.0f);
            aa_round_box(g, dipf(26.0f, dpi), dipf(94.0f, dpi) + rise,
                         dipf(580.0f, dpi), dipf(168.0f, dpi), dipf(12.0f, dpi),
                         COLORREF_TO_ARGB(255, colDangerBg), 0,
                         MAKE_ARGB(150, 214, 158, 145), dipf(1.0f, dpi));
            GdipDeleteGraphics(g);
            g = NULL;

            SetBkMode(memDc, TRANSPARENT);
            if (pa->headingFont) {
                RECT hRc = {dip(70, dpi), (int)(dipf(20.0f, dpi) + rise * 0.4f),
                            dip(604, dpi), (int)(dipf(54.0f, dpi) + rise * 0.4f)};
                SelectObject(memDc, pa->headingFont);
                SetTextColor(memDc, colInk);
                DrawTextW(memDc, L"安装未完成", -1, &hRc, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            }
            if (pa->subtitleFont && pa->failTitle[0]) {
                RECT sRc = {dip(28, dpi), (int)(dipf(58.0f, dpi) + rise * 0.6f),
                            dip(604, dpi), (int)(dipf(84.0f, dpi) + rise * 0.6f)};
                SelectObject(memDc, pa->subtitleFont);
                SetTextColor(memDc, colInkSoft);
                DrawTextW(memDc, pa->failTitle, -1, &sRc, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
            }
            if (pa->subtitleFont && pa->failDetail[0]) {
                WCHAR detailBuf[768];
                RECT dRc = {dip(44, dpi), (int)(dipf(110.0f, dpi) + rise),
                            dip(588, dpi), (int)(dipf(248.0f, dpi) + rise)};
                lstrcpynW(detailBuf, pa->failDetail, ARRAYSIZE(detailBuf));
                SelectObject(memDc, pa->subtitleFont);
                SetTextColor(memDc, colDangerInk);
                notice_lines(memDc, detailBuf, dRc, dip(22, dpi), FALSE);
            }
        }

        if (g) GdipDeleteGraphics(g);
    }

    BitBlt(targetDc, 0, 0, w, h, memDc, 0, 0, SRCCOPY);
    SelectObject(memDc, oldBmp);
    DeleteObject(memBmp);
    DeleteDC(memDc);
}

static int hit_welcome_card(const PageAppearance *pa, POINT pt)
{
    UINT dpi = pa->dpi;
    if (pa->kind != PageWelcome) return -1;
    if (pt.y < dip(148, dpi) || pt.y > dip(292, dpi)) return -1;
    for (int i = 0; i < 3; ++i) {
        int x0 = dip(26 + i * 196, dpi);
        if (pt.x >= x0 && pt.x <= x0 + dip(186, dpi)) return i;
    }
    return -1;
}

static LRESULT CALLBACK page_backdrop_proc(HWND page, UINT message, WPARAM wparam, LPARAM lparam,
                                           UINT_PTR id, DWORD_PTR data)
{
    PageAppearance *pa = (PageAppearance *)data;
    switch (message) {
    case WM_ERASEBKGND:
        if (!high_contrast()) {
            paint_page_backdrop(page, (HDC)wparam, pa);
            return 1;
        }
        break;
    case WM_PRINTCLIENT:
        if (!high_contrast()) {
            paint_page_backdrop(page, (HDC)wparam, pa);
            return 0;
        }
        break;
    case WM_MOUSEMOVE:
        if (pa->kind == PageWelcome) {
            POINT pt = {GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)};
            int hit = hit_welcome_card(pa, pt);
            if (hit != pa->hoveredCard) {
                TRACKMOUSEEVENT tme = {sizeof(tme), TME_LEAVE, page, 0};
                TrackMouseEvent(&tme);
                pa->hoveredCard = hit;
                InvalidateRect(page, NULL, TRUE);
            }
        }
        break;
    case WM_MOUSELEAVE:
        if (pa->hoveredCard != -1) {
            pa->hoveredCard = -1;
            InvalidateRect(page, NULL, TRUE);
        }
        break;
    case WM_TIMER:
        if (wparam == TimerPageAnim) {
            BOOL needMore = FALSE;
            if (pa->enterStep < 14) {
                pa->enterStep++;
                RedrawWindow(page, NULL, NULL, RDW_INVALIDATE | RDW_ERASE | RDW_ALLCHILDREN);
                needMore = (pa->enterStep < 14);
            } else if (pa->kind == PageWelcome && pa->activeWindow && animations_enabled()) {
                RECT orbRc = {dip(16, pa->dpi), dip(10, pa->dpi), dip(110, pa->dpi), dip(104, pa->dpi)};
                pa->breathTick++;
                InvalidateRect(page, &orbRc, TRUE);
                needMore = TRUE;
            }
            if (!needMore) KillTimer(page, TimerPageAnim);
            return 0;
        }
        break;
    case WM_NCDESTROY:
        KillTimer(page, TimerPageAnim);
        RemoveWindowSubclass(page, page_backdrop_proc, id);
        if (pa->heroIcon) DestroyIcon(pa->heroIcon);
        if (pa->headingFont) DeleteObject(pa->headingFont);
        if (pa->subtitleFont) DeleteObject(pa->subtitleFont);
        if (pa->badgeFont) DeleteObject(pa->badgeFont);
        if (pa->cardTitleFont) DeleteObject(pa->cardTitleFont);
        if (pa->cardBodyFont) DeleteObject(pa->cardBodyFont);
        if (IsWindow(pa->tooltip)) DestroyWindow(pa->tooltip);
        HeapFree(GetProcessHeap(), 0, pa);
        break;
    }
    return DefSubclassProc(page, message, wparam, lparam);
}

#pragma comment(linker, "/EXPORT:SetPageBackdrop=_SetPageBackdrop@12")
BOOL WINAPI SetPageBackdrop(HWND page, int pageKind, LPCWSTR metaText)
{
    DWORD_PTR existing = 0;
    PageAppearance *pa;
    UINT dpi;
    if (!page || GetWindowThreadProcessId(page, NULL) != GetCurrentThreadId()) return FALSE;
    ensure_gdiplus();
    dpi = GetDpiForWindow(page);

    if (GetWindowSubclass(page, page_backdrop_proc, 0, &existing) && existing) {
        pa = (PageAppearance *)existing;
        pa->kind = pageKind;
        if (pageKind == PageDestination && metaText) {
            compute_disk_space_label(metaText, pa->diskInfo, ARRAYSIZE(pa->diskInfo), &pa->diskPlenty);
        } else if (pageKind == PageCompleteFail) {
            parse_fail_meta(metaText, pa->failTitle, ARRAYSIZE(pa->failTitle), pa->failDetail, ARRAYSIZE(pa->failDetail));
        }
        InvalidateRect(page, NULL, TRUE);
        return TRUE;
    }

    pa = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(*pa));
    if (!pa) return FALSE;
    pa->kind = pageKind;
    pa->dpi = dpi;
    pa->hoveredCard = -1;
    pa->activeWindow = TRUE;
    pa->enterStep = animations_enabled() ? 0 : 14;
    if (pageKind == PageWelcome) {
        pa->heroIcon = load_wizard_mark(dip(40, dpi));
    }
    if (pageKind == PageDestination && metaText) {
        compute_disk_space_label(metaText, pa->diskInfo, ARRAYSIZE(pa->diskInfo), &pa->diskPlenty);
    } else if (pageKind == PageCompleteFail) {
        parse_fail_meta(metaText, pa->failTitle, ARRAYSIZE(pa->failTitle), pa->failDetail, ARRAYSIZE(pa->failDetail));
    }
    pa->headingFont = CreateFontW(-dip(22, dpi), 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                  OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, L"Microsoft YaHei UI");
    pa->subtitleFont = CreateFontW(-dip(14, dpi), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                   OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, L"Microsoft YaHei UI");
    pa->badgeFont = CreateFontW(-dip(11, dpi), 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, L"Microsoft YaHei UI");
    pa->cardTitleFont = CreateFontW(-dip(14, dpi), 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                    OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, L"Microsoft YaHei UI");
    pa->cardBodyFont = CreateFontW(-dip(12, dpi), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                   OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, L"Microsoft YaHei UI");

    if (pageKind == PageWelcome || pageKind == PageDestination) {
        pa->tooltip = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, TOOLTIPS_CLASSW, NULL,
                                      WS_POPUP | TTS_NOPREFIX | TTS_ALWAYSTIP, CW_USEDEFAULT, CW_USEDEFAULT,
                                      CW_USEDEFAULT, CW_USEDEFAULT, page, NULL, NULL, NULL);
        if (pa->tooltip) {
            if (pageKind == PageWelcome) {
                static WCHAR orbTip[] = L"十七°OS 模块化专业 Agent 桌面系统";
                static WCHAR tips[3][96] = {
                    L"极简宿主首屏脚本 < 40 KiB，业务能力完全按需加载",
                    L"官方与第三方扩展均强制校验 Ed25519 签名与 SHA-256 摘要",
                    L"采用单阶段暂存与原子目录切换，升级失败自动回滚上一版"
                };
                TOOLINFOW orbTi = {0};
                orbTi.cbSize = sizeof(orbTi);
                orbTi.uFlags = TTF_SUBCLASS;
                orbTi.hwnd = page;
                orbTi.uId = 99;
                SetRect(&orbTi.rect, dip(24, dpi), dip(16, dpi), dip(100, dpi), dip(92, dpi));
                orbTi.lpszText = orbTip;
                SendMessageW(pa->tooltip, TTM_ADDTOOLW, 0, (LPARAM)&orbTi);
                for (int i = 0; i < 3; ++i) {
                    TOOLINFOW ti = {0};
                    ti.cbSize = sizeof(ti);
                    ti.uFlags = TTF_SUBCLASS;
                    ti.hwnd = page;
                    ti.uId = (UINT_PTR)(100 + i);
                    SetRect(&ti.rect, dip(26 + i * 196, dpi), dip(148, dpi),
                            dip(26 + i * 196 + 186, dpi), dip(292, dpi));
                    ti.lpszText = tips[i];
                    SendMessageW(pa->tooltip, TTM_ADDTOOLW, 0, (LPARAM)&ti);
                }
            } else if (pageKind == PageDestination) {
                static WCHAR diskTip[] = L"实时检测目标安装磁盘分区的剩余可用容量";
                TOOLINFOW dti = {0};
                dti.cbSize = sizeof(dti);
                dti.uFlags = TTF_SUBCLASS;
                dti.hwnd = page;
                dti.uId = 201;
                SetRect(&dti.rect, dip(364, dpi), dip(110, dpi), dip(592, dpi), dip(140, dpi));
                dti.lpszText = diskTip;
                SendMessageW(pa->tooltip, TTM_ADDTOOLW, 0, (LPARAM)&dti);
            }
        }
    }

    SetWindowLongPtrW(page, GWL_STYLE, GetWindowLongPtrW(page, GWL_STYLE) | WS_CLIPCHILDREN);
    if (!SetWindowSubclass(page, page_backdrop_proc, 0, (DWORD_PTR)pa)) {
        if (pa->heroIcon) DestroyIcon(pa->heroIcon);
        if (pa->headingFont) DeleteObject(pa->headingFont);
        if (pa->subtitleFont) DeleteObject(pa->subtitleFont);
        if (pa->badgeFont) DeleteObject(pa->badgeFont);
        if (pa->cardTitleFont) DeleteObject(pa->cardTitleFont);
        if (pa->cardBodyFont) DeleteObject(pa->cardBodyFont);
        if (pa->tooltip) DestroyWindow(pa->tooltip);
        HeapFree(GetProcessHeap(), 0, pa);
        return FALSE;
    }

    if (animations_enabled()) {
        SetTimer(page, TimerPageAnim, (pageKind == PageWelcome) ? 28 : 16, NULL);
    }
    InvalidateRect(page, NULL, TRUE);
    return TRUE;
}

/* ============================================================================
   Outer Window Frame, 4-Step Journey Stepper & Studio Island Chrome
   ============================================================================ */
static void paint_frame(HWND window, HDC targetDc, const FrameAppearance *frame)
{
    RECT bounds;
    int w, h;
    HDC memDc;
    HBITMAP memBmp, oldBmp;
    GpGraphics *g = NULL;
    UINT dpi = frame->dpi;
    int dx, dy;

    if (!GetClientRect(window, &bounds)) return;
    w = bounds.right - bounds.left;
    h = bounds.bottom - bounds.top;
    if (w <= 0 || h <= 0) return;

    dx = max(0, w - dip(660, dpi));
    dy = max(0, h - dip(428, dpi));

    ensure_gdiplus();
    memDc = CreateCompatibleDC(targetDc);
    if (!memDc) return;
    memBmp = CreateCompatibleBitmap(targetDc, w, h);
    if (!memBmp) {
        DeleteDC(memDc);
        return;
    }
    oldBmp = (HBITMAP)SelectObject(memDc, memBmp);

    {
        HBRUSH bg = CreateSolidBrush(colCanvas);
        if (bg) {
            FillRect(memDc, &bounds, bg);
            DeleteObject(bg);
        }
    }

    if (GdipCreateFromHDC(memDc, &g) == 0 && g) {
        GdipSetSmoothingMode(g, SmoothingModeAntiAlias);

        /* Outer window hairline border */
        if (!frame->maximized) {
            float rad = frame->dwmRounded ? dipf(8.0f, dpi) : dipf(10.0f, dpi);
            aa_round_box(g, 0.5f, 0.5f, (float)w - 1.0f, (float)h - 1.0f, rad,
                         0, 0, MAKE_ARGB(220, 198, 206, 202), dipf(1.0f, dpi));
        }

        /* Inset Warm-White Studio Island Card framing the active page */
        {
            float ix = (float)(dip(13, dpi) + dx / 2);
            float iy = (float)(dip(45, dpi) + dy / 2);
            float iw = (float)dip(634, dpi);
            float ih = (float)dip(322, dpi);
            aa_round_box(g, ix, iy, iw, ih, dipf(14.0f, dpi),
                         COLORREF_TO_ARGB(255, colPaper), 0,
                         COLORREF_TO_ARGB(255, colEdge), dipf(1.0f, dpi));
        }

        /* Version Badge Pill next to Window Title */
        if (frame->version[0]) {
            BOOL vHot = (frame->hoveredHeader == 0);
            aa_round_box(g, dipf(124.0f, dpi), dipf(13.0f, dpi), dipf(54.0f, dpi), dipf(20.0f, dpi),
                         dipf(10.0f, dpi), COLORREF_TO_ARGB(255, vHot ? blend_rgb(colWash, colAccent, 38) : colWash), 0,
                         MAKE_ARGB(vHot ? 140 : 60, 15, 118, 106), dipf(1.0f, dpi));
        }

        /* Top 4-Step Journey Stepper (1 欢迎 · 2 位置 · 3 安装 · 4 完成) */
        if (frame->stage >= 1 && frame->stage <= 5) {
            int activeStage = (frame->stage == 5) ? 4 : frame->stage;
            for (int i = 0; i < 4; ++i) {
                int stepNum = i + 1;
                BOOL sHot = (frame->hoveredHeader == stepNum);
                float sx = (float)(w - dip(396, dpi) + dip(i * 68, dpi));
                float sy = dipf(11.0f, dpi);
                float sw = dipf(60.0f, dpi);
                float sh = dipf(24.0f, dpi);

                if (i < 3) {
                    GpPen *cp = NULL;
                    COLORREF lineC = (stepNum < activeStage) ? colAccent : RGB(210, 217, 214);
                    if (GdipCreatePen1(COLORREF_TO_ARGB(255, lineC), dipf(1.2f, dpi), UnitPixel, &cp) == 0 && cp) {
                        GdipDrawLine(g, cp, sx + sw + dipf(1.5f, dpi), sy + sh * 0.5f,
                                     sx + dipf(68.0f, dpi) - dipf(1.5f, dpi), sy + sh * 0.5f);
                        GdipDeletePen(cp);
                    }
                }

                if (stepNum == activeStage) {
                    COLORREF pillFill = (frame->stage == 5) ? colDangerBg : (sHot ? blend_rgb(colWash, colAccent, 32) : colWash);
                    COLORREF pillEdge = (frame->stage == 5) ? colDangerInk : colAccent;
                    aa_round_box(g, sx, sy, sw, sh, dipf(12.0f, dpi),
                                 COLORREF_TO_ARGB(255, pillFill), 0,
                                 COLORREF_TO_ARGB(sHot ? 180 : 120, pillEdge), dipf(1.0f, dpi));
                } else if (stepNum < activeStage) {
                    if (sHot) {
                        aa_round_box(g, sx, sy, sw, sh, dipf(12.0f, dpi),
                                     MAKE_ARGB(140, 230, 242, 238), 0, MAKE_ARGB(80, 15, 118, 106), dipf(1.0f, dpi));
                    }
                    aa_circle(g, sx + dipf(11.0f, dpi), sy + sh * 0.5f, dipf(7.0f, dpi),
                              COLORREF_TO_ARGB(255, colAccent), 0, 0.0f);
                    aa_checkmark(g, sx + dipf(11.0f, dpi), sy + sh * 0.5f, dipf(0.55f, dpi),
                                 dipf(1.5f, dpi), MAKE_ARGB(255, 255, 255, 255), 1.0f);
                } else if (sHot) {
                    aa_round_box(g, sx, sy, sw, sh, dipf(12.0f, dpi),
                                 MAKE_ARGB(150, 250, 249, 245), 0, COLORREF_TO_ARGB(180, colEdge), dipf(1.0f, dpi));
                }
            }
        }

        GdipDeleteGraphics(g);
        g = NULL;
    }

    if (frame->mark) {
        int msz = dip(20, dpi);
        DrawIconEx(memDc, dip(16, dpi), dip(13, dpi), frame->mark, msz, msz, 0, NULL, DI_NORMAL);
    }

    SetBkMode(memDc, TRANSPARENT);
    {
        RECT tr = {dip(43, dpi), 0, dip(122, dpi), dip(45, dpi)};
        SelectObject(memDc, frame->titleCjkFont ? frame->titleCjkFont : frame->titleFont);
        SetTextColor(memDc, colInk);
        DrawTextW(memDc, L"十七°OS", -1, &tr, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
    }
    if (frame->version[0] && frame->pillFont) {
        RECT vr = {dip(124, dpi), dip(13, dpi), dip(178, dpi), dip(33, dpi)};
        SelectObject(memDc, frame->pillFont);
        SetTextColor(memDc, colAccent);
        DrawTextW(memDc, frame->version, -1, &vr, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
    }

    if (frame->stage >= 1 && frame->stage <= 5 && frame->pillFont) {
        static const LPCWSTR stepNames[4] = {L"1 欢迎", L"2 位置", L"3 安装", L"4 完成"};
        static const LPCWSTR doneNames[4] = {L"欢迎", L"位置", L"安装", L"完成"};
        int activeStage = (frame->stage == 5) ? 4 : frame->stage;
        SelectObject(memDc, frame->pillFont);
        for (int i = 0; i < 4; ++i) {
            int stepNum = i + 1;
            int sx = w - dip(396, dpi) + dip(i * 68, dpi);
            RECT sr = {sx + (stepNum < activeStage ? dip(20, dpi) : 0), dip(11, dpi), sx + dip(60, dpi), dip(35, dpi)};
            if (stepNum == activeStage) {
                SetTextColor(memDc, (frame->stage == 5) ? colDangerInk : colAccent);
                DrawTextW(memDc, stepNames[i], -1, &sr, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            } else if (stepNum < activeStage) {
                SetTextColor(memDc, colInkSoft);
                DrawTextW(memDc, doneNames[i], -1, &sr, DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            } else {
                SetTextColor(memDc, colMuted);
                DrawTextW(memDc, stepNames[i], -1, &sr, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
            }
        }
    }

    if (frame->footerFont) {
        RECT fr = {dip(20, dpi) + dx / 2, h - dip(60, dpi), dip(410, dpi) + dx / 2, h - dip(10, dpi)};
        SelectObject(memDc, frame->footerFont);
        SetTextColor(memDc, colMuted);
        DrawTextW(memDc, L"当前账户安全安装 · 无需系统管理员权限", -1, &fr,
                  DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);
    }

    draw_parent_focus(window, memDc);

    BitBlt(targetDc, 0, 0, w, h, memDc, 0, 0, SRCCOPY);
    SelectObject(memDc, oldBmp);
    DeleteObject(memBmp);
    DeleteDC(memDc);
}

static LRESULT CALLBACK cancel_state(HWND cancel, UINT message, WPARAM wparam, LPARAM lparam,
                                     UINT_PTR id, DWORD_PTR closeHandle)
{
    HWND close = (HWND)closeHandle;
    if (message == WM_ENABLE && IsWindow(close)) {
        LPCWSTR label = wparam ? L"关闭安装向导" : L"安装正在提交";
        EnableWindow(close, wparam != 0);
        SetWindowTextW(close, label);
        ThemeControl(close, CaptionClose, label);
    } else if (message == WM_NCDESTROY) {
        RemoveWindowSubclass(cancel, cancel_state, id);
    }
    return DefSubclassProc(cancel, message, wparam, lparam);
}

static void position_frame(HWND window, FrameAppearance *frame, BOOL maximized)
{
    RECT client;
    const UINT dpi = frame->dpi;
    const int baseWidth = dip(660, dpi);
    const int baseHeight = dip(428, dpi);
    int dx, dy;
    if (!GetClientRect(window, &client)) return;
    dx = max(0, client.right - baseWidth);
    dy = max(0, client.bottom - baseHeight);

    SetWindowPos(frame->minimize, HWND_TOP, client.right - dip(108, dpi), dip(9, dpi),
                 dip(30, dpi), dip(28, dpi), SWP_NOACTIVATE | SWP_SHOWWINDOW);
    SetWindowPos(frame->maximize, HWND_TOP, client.right - dip(75, dpi), dip(9, dpi),
                 dip(30, dpi), dip(28, dpi), SWP_NOACTIVATE | SWP_SHOWWINDOW);
    SetWindowPos(frame->close, HWND_TOP, client.right - dip(42, dpi), dip(9, dpi),
                 dip(30, dpi), dip(28, dpi), SWP_NOACTIVATE | SWP_SHOWWINDOW);

    if (frame->page && GetParent(frame->page) == window) {
        SetWindowPos(frame->page, NULL, dip(14, dpi) + dx / 2, dip(46, dpi) + dy / 2,
                     dip(632, dpi), dip(320, dpi), SWP_NOZORDER | SWP_NOACTIVATE);
    }
    for (int id = IDOK; id <= 3; ++id) {
        HWND button = GetDlgItem(window, id);
        if (button) {
            int bx = (id == IDOK) ? dip(532, dpi) : dip(430, dpi);
            int bw = (id == IDOK) ? dip(116, dpi) : dip(96, dpi);
            SetWindowPos(button, NULL, dx / 2 + bx, dy + dip(378, dpi), bw, dip(40, dpi),
                         SWP_NOZORDER | SWP_NOACTIVATE);
        }
    }

    if (frame->headerTip) {
        static WCHAR hTips[5][80] = {
            L"十七°OS 安装程序 · 当前构建版本号",
            L"第 1 步：欢迎与模块化桌面架构概览",
            L"第 2 步：选择目标磁盘分区与安装目录",
            L"第 3 步：展开核心环境并提交原子事务",
            L"第 4 步：配置快捷启动入口并完成安装"
        };
        TOOLINFOW ti = {0};
        ti.cbSize = sizeof(ti);
        ti.uFlags = TTF_SUBCLASS;
        ti.hwnd = window;
        ti.uId = 500;
        SetRect(&ti.rect, dip(122, dpi), dip(10, dpi), dip(180, dpi), dip(36, dpi));
        ti.lpszText = hTips[0];
        SendMessageW(frame->headerTip, TTM_DELTOOLW, 0, (LPARAM)&ti);
        SendMessageW(frame->headerTip, TTM_ADDTOOLW, 0, (LPARAM)&ti);
        for (int i = 0; i < 4; ++i) {
            int sx = client.right - dip(396, dpi) + dip(i * 68, dpi);
            ti.uId = (UINT_PTR)(501 + i);
            SetRect(&ti.rect, sx, dip(10, dpi), sx + dip(60, dpi), dip(36, dpi));
            ti.lpszText = hTips[i + 1];
            SendMessageW(frame->headerTip, TTM_DELTOOLW, 0, (LPARAM)&ti);
            SendMessageW(frame->headerTip, TTM_ADDTOOLW, 0, (LPARAM)&ti);
        }
    }

    if (!frame->regionReady || frame->maximized != maximized) {
        LPCWSTR label = maximized ? L"还原安装向导" : L"最大化安装向导";
        frame->regionReady = TRUE;
        frame->maximized = maximized;
        SetWindowTextW(frame->maximize, label);
        ThemeControl(frame->maximize, CaptionMaximize, label);
        if (!frame->dwmRounded) {
            if (maximized) {
                SetWindowRgn(window, NULL, TRUE);
            } else {
                int radius = dip(10, dpi) * 2;
                HRGN shape = CreateRoundRectRgn(0, 0, client.right + 1, client.bottom + 1, radius, radius);
                if (shape && !SetWindowRgn(window, shape, TRUE)) DeleteObject(shape);
            }
        }
    }
    InvalidateRect(window, NULL, TRUE);
}

#pragma comment(linker, "/EXPORT:LayoutFramePage=_LayoutFramePage@8")
void WINAPI LayoutFramePage(HWND window, HWND page)
{
    DWORD_PTR data;
    if (page && GetParent(page) == window && GetWindowSubclass(window, frame_proc, 0, &data)) {
        FrameAppearance *frame = (FrameAppearance *)data;
        frame->page = page;
        if (!IsIconic(window)) position_frame(window, frame, IsZoomed(window));
    }
}

#pragma comment(linker, "/EXPORT:SetWizardStage=_SetWizardStage@12")
void WINAPI SetWizardStage(HWND window, int stage, LPCWSTR versionText)
{
    DWORD_PTR data;
    if (window && GetWindowSubclass(window, frame_proc, 0, &data) && data) {
        FrameAppearance *frame = (FrameAppearance *)data;
        frame->stage = stage;
        if (versionText && versionText[0]) {
            lstrcpynW(frame->version, versionText, ARRAYSIZE(frame->version));
        }
        InvalidateRect(window, NULL, FALSE);
    }
}

static int hit_header_pill(HWND window, const FrameAppearance *frame, POINT pt)
{
    RECT area;
    UINT dpi = frame->dpi;
    if (!GetClientRect(window, &area)) return -1;
    if (pt.y < dip(10, dpi) || pt.y > dip(36, dpi)) return -1;
    if (frame->version[0] && pt.x >= dip(122, dpi) && pt.x <= dip(180, dpi)) return 0;
    for (int i = 0; i < 4; ++i) {
        int sx = area.right - dip(396, dpi) + dip(i * 68, dpi);
        if (pt.x >= sx && pt.x <= sx + dip(60, dpi)) return i + 1;
    }
    return -1;
}

static LRESULT CALLBACK frame_proc(HWND window, UINT message, WPARAM wparam, LPARAM lparam,
                                    UINT_PTR id, DWORD_PTR data)
{
    FrameAppearance *frame = (FrameAppearance *)data;
    switch (message) {
    case WM_NCCALCSIZE:
    case WM_NCPAINT:
        return 0;
    case WM_NCACTIVATE:
        return DefSubclassProc(window, message, wparam, (LPARAM)-1);
    case WM_ACTIVATE:
        if (frame->page) {
            DWORD_PTR paData = 0;
            if (GetWindowSubclass(frame->page, page_backdrop_proc, 0, &paData) && paData) {
                PageAppearance *pa = (PageAppearance *)paData;
                pa->activeWindow = (LOWORD(wparam) != WA_INACTIVE);
                if (pa->activeWindow && pa->kind == PageWelcome && animations_enabled())
                    SetTimer(frame->page, TimerPageAnim, 28, NULL);
            }
        }
        break;
    case WM_NCHITTEST: {
        POINT point = {GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)};
        RECT area;
        ScreenToClient(window, &point);
        GetClientRect(window, &area);
        if (PtInRect(&area, point) && point.y < dip(45, frame->dpi) &&
            point.x < area.right - dip(114, frame->dpi)) {
            if (hit_header_pill(window, frame, point) >= 0) return HTCLIENT;
            return HTCAPTION;
        }
        return HTCLIENT;
    }
    case WM_MOUSEMOVE: {
        POINT pt = {GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)};
        int hit = hit_header_pill(window, frame, pt);
        if (hit != frame->hoveredHeader) {
            RECT hdr = {0, 0, 2000, dip(45, frame->dpi)};
            TRACKMOUSEEVENT tme = {sizeof(tme), TME_LEAVE, window, 0};
            TrackMouseEvent(&tme);
            frame->hoveredHeader = hit;
            InvalidateRect(window, &hdr, FALSE);
        }
        break;
    }
    case WM_MOUSELEAVE:
        if (frame->hoveredHeader != -1) {
            RECT hdr = {0, 0, 2000, dip(45, frame->dpi)};
            frame->hoveredHeader = -1;
            InvalidateRect(window, &hdr, FALSE);
        }
        break;
    case WM_LBUTTONDOWN: {
        POINT pt = {GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)};
        if (pt.y < dip(45, frame->dpi)) {
            ReleaseCapture();
            SendMessageW(window, WM_NCLBUTTONDOWN, HTCAPTION, 0);
            return 0;
        }
        break;
    }
    case WM_SIZE:
        if (wparam != SIZE_MINIMIZED) position_frame(window, frame, wparam == SIZE_MAXIMIZED);
        break;
    case WM_ERASEBKGND:
        paint_frame(window, (HDC)wparam, frame);
        return 1;
    case WM_PRINTCLIENT:
        paint_frame(window, (HDC)wparam, frame);
        return 0;
    case WM_COMMAND:
        if (HIWORD(wparam) == BN_CLICKED && lparam && IsWindowEnabled((HWND)lparam)) {
            if (LOWORD(wparam) == CaptionCloseId && (HWND)lparam == frame->close)
                PostMessageW(window, WM_SYSCOMMAND, SC_CLOSE, 0);
            else if (LOWORD(wparam) == CaptionMinimizeId && (HWND)lparam == frame->minimize)
                PostMessageW(window, WM_SYSCOMMAND, SC_MINIMIZE, 0);
            else if (LOWORD(wparam) == CaptionMaximizeId && (HWND)lparam == frame->maximize)
                PostMessageW(window, WM_SYSCOMMAND, IsZoomed(window) ? SC_RESTORE : SC_MAXIMIZE, 0);
            else
                break;
            return 0;
        }
        break;
    case WM_NCDESTROY:
        RemoveWindowSubclass(window, frame_proc, id);
        if (IsWindow(frame->headerTip)) DestroyWindow(frame->headerTip);
        if (frame->titleFont) DeleteObject(frame->titleFont);
        if (frame->pillFont) DeleteObject(frame->pillFont);
        if (frame->footerFont) DeleteObject(frame->footerFont);
        if (frame->mark) DestroyIcon(frame->mark);
        HeapFree(GetProcessHeap(), 0, frame);
        break;
    }
    return DefSubclassProc(window, message, wparam, lparam);
}

static BOOL configure_window_styles(HWND window, BOOL decorated)
{
    LONG_PTR style = GetWindowLongPtrW(window, GWL_STYLE);
    LONG_PTR desired = style | WS_MINIMIZEBOX | WS_MAXIMIZEBOX | WS_CLIPCHILDREN;
    if (!style) return FALSE;
    if (!decorated) desired &= ~(LONG_PTR)WS_CAPTION;
    return style == desired || SetWindowLongPtrW(window, GWL_STYLE, desired) != 0;
}

#pragma comment(linker, "/EXPORT:ThemeFrame=_ThemeFrame@12")
BOOL WINAPI ThemeFrame(HWND window, LPCWSTR title, HFONT titleCjkFont)
{
    HWND cancel = GetDlgItem(window, IDCANCEL);
    FrameAppearance *frame;
    int width;
    DWORD_PTR existing;
    RECT workArea;
    if (!cancel || GetWindowThreadProcessId(window, NULL) != GetCurrentThreadId()) return FALSE;
    ensure_gdiplus();
    if (high_contrast()) {
        if (configure_window_styles(window, TRUE))
            SetWindowPos(window, NULL, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        return FALSE;
    }
    if (GetWindowSubclass(window, frame_proc, 0, &existing)) return TRUE;
    frame = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(*frame));
    if (!frame) return FALSE;
    frame->dpi = GetDpiForWindow(window);
    frame->stage = 1;
    frame->hoveredHeader = -1;
    frame->headerTip = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, TOOLTIPS_CLASSW, NULL,
                                       WS_POPUP | TTS_NOPREFIX | TTS_ALWAYSTIP, CW_USEDEFAULT, CW_USEDEFAULT,
                                       CW_USEDEFAULT, CW_USEDEFAULT, window, NULL, NULL, NULL);
    lstrcpynW(frame->title, title, ARRAYSIZE(frame->title));
    frame->titleCjkFont = titleCjkFont;
    frame->titleFont = CreateFontW(-dip(14, frame->dpi), 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                   OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                                   DEFAULT_PITCH, L"Segoe UI");
    frame->pillFont = CreateFontW(-dip(11, frame->dpi), 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                  OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                                  DEFAULT_PITCH, L"Microsoft YaHei UI");
    frame->footerFont = CreateFontW(-dip(12, frame->dpi), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                    OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                                    DEFAULT_PITCH, L"Microsoft YaHei UI");
    width = dip(20, frame->dpi);
    frame->mark = load_wizard_mark(width);
    frame->close = CreateWindowExW(0, WC_BUTTONW, L"关闭安装向导", WS_CHILD | WS_TABSTOP | BS_PUSHBUTTON,
                                  0, 0, 1, 1, window, (HMENU)(UINT_PTR)CaptionCloseId, NULL, NULL);
    frame->minimize = CreateWindowExW(0, WC_BUTTONW, L"最小化安装向导", WS_CHILD | WS_TABSTOP | BS_PUSHBUTTON,
                                     0, 0, 1, 1, window, (HMENU)(UINT_PTR)CaptionMinimizeId, NULL, NULL);
    frame->maximize = CreateWindowExW(0, WC_BUTTONW, L"最大化安装向导", WS_CHILD | WS_TABSTOP | BS_PUSHBUTTON,
                                     0, 0, 1, 1, window, (HMENU)(UINT_PTR)CaptionMaximizeId, NULL, NULL);
    if (!frame->titleFont || !frame->mark || !frame->close || !ThemeControl(frame->close, CaptionClose, L"关闭安装向导") ||
        !frame->minimize || !ThemeControl(frame->minimize, CaptionMinimize, L"最小化安装向导") ||
        !frame->maximize || !ThemeControl(frame->maximize, CaptionMaximize, L"最大化安装向导") ||
        !SetWindowSubclass(cancel, cancel_state, 0, (DWORD_PTR)frame->close) ||
        !SetWindowSubclass(window, frame_proc, 0, (DWORD_PTR)frame) ||
        !configure_window_styles(window, FALSE)) {
        RemoveWindowSubclass(window, frame_proc, 0);
        RemoveWindowSubclass(cancel, cancel_state, 0);
        if (frame->headerTip) DestroyWindow(frame->headerTip);
        if (frame->close) DestroyWindow(frame->close);
        if (frame->minimize) DestroyWindow(frame->minimize);
        if (frame->maximize) DestroyWindow(frame->maximize);
        if (frame->titleFont) DeleteObject(frame->titleFont);
        if (frame->pillFont) DeleteObject(frame->pillFont);
        if (frame->footerFont) DeleteObject(frame->footerFont);
        if (frame->mark) DestroyIcon(frame->mark);
        HeapFree(GetProcessHeap(), 0, frame);
        return FALSE;
    }

    frame->dwmRounded = try_enable_dwm_rounded_corners(window);
    if (SystemParametersInfoW(SPI_GETWORKAREA, 0, &workArea, 0)) {
        int winW = dip(660, frame->dpi);
        int winH = dip(428, frame->dpi);
        int cx = workArea.left + (workArea.right - workArea.left - winW) / 2;
        int cy = workArea.top + (workArea.bottom - workArea.top - winH) / 2;
        SetWindowPos(window, NULL, cx, cy, winW, winH, SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    } else {
        SetWindowPos(window, NULL, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    }
    position_frame(window, frame, IsZoomed(window));
    return TRUE;
}

/* ============================================================================
   Anti-Aliased Recessed Path Input Frame
   ============================================================================ */
static void draw_path_frame(HWND path, HDC dc)
{
    RECT window, client;
    POINT origin = {0, 0};
    UINT dpi = GetDpiForWindow(path);
    int saved = SaveDC(dc);
    GpGraphics *g = NULL;
    BOOL focused = (GetFocus() == path);
    if (!saved) return;
    ensure_gdiplus();
    GetWindowRect(path, &window);
    ClientToScreen(path, &origin);
    GetClientRect(path, &client);
    OffsetRect(&client, origin.x - window.left, origin.y - window.top);
    ExcludeClipRect(dc, client.left, client.top, client.right, client.bottom);
    OffsetRect(&window, -window.left, -window.top);

    {
        HBRUSH cardBg = CreateSolidBrush(colRaised);
        if (cardBg) {
            FillRect(dc, &window, cardBg);
            DeleteObject(cardBg);
        }
    }
    if (GdipCreateFromHDC(dc, &g) == 0 && g) {
        POINT cur = {0, 0};
        RECT screenRc;
        BOOL hot = FALSE;
        COLORREF edgeCol;
        if (GetWindowRect(path, &screenRc) && GetCursorPos(&cur)) hot = PtInRect(&screenRc, cur);
        edgeCol = focused ? colAccent : (hot ? blend_rgb(colEdge, colAccent, 130) : colEdge);
        GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
        aa_round_box(g, 0.75f, 0.75f, (float)window.right - 1.5f, (float)window.bottom - 1.5f,
                     dipf(8.0f, dpi), COLORREF_TO_ARGB(255, hot ? RGB(241, 246, 244) : colRecessed), 0,
                     COLORREF_TO_ARGB(255, edgeCol), dipf(focused ? 1.4f : (hot ? 1.2f : 1.0f), dpi));
        GdipDeleteGraphics(g);
    }
    RestoreDC(dc, saved);
}

static LRESULT CALLBACK path_proc(HWND path, UINT message, WPARAM wparam, LPARAM lparam, UINT_PTR id, DWORD_PTR data)
{
    if (!data && message != WM_NCDESTROY) return DefSubclassProc(path, message, wparam, lparam);
    switch (message) {
    case WM_NCCALCSIZE:
        InflateRect((RECT *)lparam, -dip(1, (UINT)data), -dip(8, (UINT)data));
        return 0;
    case WM_NCPAINT: {
        HDC dc = GetWindowDC(path);
        if (dc) {
            draw_path_frame(path, dc);
            ReleaseDC(path, dc);
        }
        return 0;
    }
    case WM_PRINT:
        if (lparam & PRF_NONCLIENT) draw_path_frame(path, (HDC)wparam);
        return DefSubclassProc(path, message, wparam, lparam & ~PRF_NONCLIENT);
    case WM_MOUSEMOVE: {
        TRACKMOUSEEVENT tme = {sizeof(tme), TME_LEAVE, path, 0};
        TrackMouseEvent(&tme);
        RedrawWindow(path, NULL, NULL, RDW_FRAME | RDW_INVALIDATE);
        break;
    }
    case WM_MOUSELEAVE:
        RedrawWindow(path, NULL, NULL, RDW_FRAME | RDW_INVALIDATE);
        break;
    case WM_SETFOCUS:
    case WM_KILLFOCUS:
    case WM_UPDATEUISTATE:
        SetWindowPos(path, NULL, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        redraw_focus_margin(path);
        break;
    case WM_NCDESTROY: {
        HWND parent = GetParent(path);
        DWORD_PTR tooltip;
        RemoveWindowSubclass(path, path_proc, id);
        if (GetWindowSubclass(parent, parent_proc, 0, &tooltip) && IsWindow((HWND)tooltip)) {
            TOOLINFOW info = tool(path, NULL);
            SendMessageW((HWND)tooltip, TTM_DELTOOLW, 0, (LPARAM)&info);
        }
        break;
    }
    }
    return DefSubclassProc(path, message, wparam, lparam);
}

#pragma comment(linker, "/EXPORT:ThemePath=_ThemePath@4")
BOOL WINAPI ThemePath(HWND path)
{
    static WCHAR tooltipText[] = L"当前选定目录路径（点击右侧按钮可自由更改至任意磁盘分区）";
    DWORD_PTR tooltip;
    UINT dpi = GetDpiForWindow(path);
    if (GetWindowThreadProcessId(path, NULL) != GetCurrentThreadId()) return FALSE;
    ensure_gdiplus();
    if (high_contrast()) dpi = 0;
    if (!SetWindowSubclass(path, path_proc, 0, dpi)) return FALSE;
    if (watch_parent(GetParent(path), &tooltip) && tooltip) {
        TOOLINFOW info = tool(path, tooltipText);
        SendMessageW((HWND)tooltip, TTM_ADDTOOLW, 0, (LPARAM)&info);
    }
    if (!dpi) return TRUE;
    SendMessageW(path, EM_SETMARGINS, EC_LEFTMARGIN | EC_RIGHTMARGIN, MAKELPARAM(dip(11, dpi), dip(11, dpi)));
    SetWindowPos(path, NULL, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    return TRUE;
}

/* ============================================================================
   Fluid Spring-Smoothed Progress Bar + Specular Shimmer Wave + Pill Badge
   ============================================================================ */
static int progress_permille(HWND progress)
{
    PBRANGE range = {0};
    int value = (int)SendMessageW(progress, PBM_GETPOS, 0, 0);
    SendMessageW(progress, PBM_GETRANGE, FALSE, (LPARAM)&range);
    if (range.iHigh <= range.iLow || value <= range.iLow) return 0;
    if (value >= range.iHigh) return 1000;
    return (int)(((LONGLONG)value - range.iLow) * 1000LL / ((LONGLONG)range.iHigh - range.iLow));
}

static void sync_progress_pill_text(ProgressAppearance *appearance)
{
    int pct = (appearance->visualPermille + 5) / 10;
    if (pct < 0) pct = 0;
    if (pct > 100) pct = 100;
    if (pct != appearance->lastPercent) {
        WCHAR buf[8];
        wsprintfW(buf, L"%d%%", pct);
        SetWindowTextW(appearance->value, buf);
        InvalidateRect(appearance->value, NULL, FALSE);
        appearance->lastPercent = pct;
    }
}

static void draw_progress_pill_label(HWND label, HDC targetDc, HFONT font)
{
    RECT rc;
    int w, h;
    HDC memDc;
    HBITMAP memBmp, oldBmp;
    GpGraphics *g = NULL;
    UINT dpi = GetDpiForWindow(label);
    WCHAR text[16];

    if (!GetClientRect(label, &rc)) return;
    w = rc.right - rc.left;
    h = rc.bottom - rc.top;
    if (w <= 0 || h <= 0) return;

    ensure_gdiplus();
    memDc = CreateCompatibleDC(targetDc);
    if (!memDc) return;
    memBmp = CreateCompatibleBitmap(targetDc, w, h);
    if (!memBmp) {
        DeleteDC(memDc);
        return;
    }
    oldBmp = (HBITMAP)SelectObject(memDc, memBmp);

    {
        HBRUSH bg = CreateSolidBrush(colRaised);
        if (bg) {
            FillRect(memDc, &rc, bg);
            DeleteObject(bg);
        }
    }
    if (GdipCreateFromHDC(memDc, &g) == 0 && g) {
        GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
        aa_round_box(g, 0.5f, 0.5f, (float)w - 1.0f, (float)h - 1.0f, (float)h * 0.5f,
                     COLORREF_TO_ARGB(255, colWash), 0, MAKE_ARGB(70, 15, 118, 106), dipf(1.0f, dpi));
        GdipDeleteGraphics(g);
    }
    if (font) SelectObject(memDc, font);
    SetBkMode(memDc, TRANSPARENT);
    SetTextColor(memDc, colAccent);
    GetWindowTextW(label, text, ARRAYSIZE(text));
    DrawTextW(memDc, text, -1, &rc, DT_CENTER | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX);

    BitBlt(targetDc, 0, 0, w, h, memDc, 0, 0, SRCCOPY);
    SelectObject(memDc, oldBmp);
    DeleteObject(memBmp);
    DeleteDC(memDc);
}

static LRESULT CALLBACK pill_label_proc(HWND label, UINT message, WPARAM wparam, LPARAM lparam,
                                        UINT_PTR id, DWORD_PTR data)
{
    if (message == WM_PAINT && !high_contrast()) {
        PAINTSTRUCT ps;
        HDC dc = BeginPaint(label, &ps);
        if (dc) draw_progress_pill_label(label, dc, (HFONT)data);
        EndPaint(label, &ps);
        return 0;
    } else if ((message == WM_PRINTCLIENT || message == WM_PRINT) && !high_contrast()) {
        draw_progress_pill_label(label, (HDC)wparam, (HFONT)data);
        return 0;
    } else if (message == WM_NCDESTROY) {
        RemoveWindowSubclass(label, pill_label_proc, id);
    }
    return DefSubclassProc(label, message, wparam, lparam);
}

static void draw_progress(HWND progress, HDC targetDc, const ProgressAppearance *appearance)
{
    RECT bounds;
    int w, h;
    HDC memDc;
    HBITMAP memBmp, oldBmp;
    GpGraphics *g = NULL;
    UINT dpi = GetDpiForWindow(progress);
    float rad;

    if (!GetClientRect(progress, &bounds)) return;
    w = bounds.right - bounds.left;
    h = bounds.bottom - bounds.top;
    if (w <= 0 || h <= 0) return;

    ensure_gdiplus();
    memDc = CreateCompatibleDC(targetDc);
    if (!memDc) return;
    memBmp = CreateCompatibleBitmap(targetDc, w, h);
    if (!memBmp) {
        DeleteDC(memDc);
        return;
    }
    oldBmp = (HBITMAP)SelectObject(memDc, memBmp);

    {
        HBRUSH bg = CreateSolidBrush(colRaised);
        if (bg) {
            FillRect(memDc, &bounds, bg);
            DeleteObject(bg);
        }
    }

    rad = (float)h * 0.5f;
    if (GdipCreateFromHDC(memDc, &g) == 0 && g) {
        GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
        aa_round_box(g, 0.0f, 0.0f, (float)w, (float)h, rad, COLORREF_TO_ARGB(255, colTrack), 0, 0, 0.0f);

        if (appearance->visualPermille > 0) {
            float fillW = (float)w * ((float)appearance->visualPermille / 1000.0f);
            if (fillW < (float)h) fillW = (float)h;
            if (fillW > (float)w) fillW = (float)w;

            {
                GpPath *barPath = create_round_path(0.0f, 0.0f, fillW, (float)h, rad);
                if (barPath) {
                    GpRectF gr = {0.0f, 0.0f, fillW + 1.0f, (float)h};
                    GpLineGradient *grad = NULL;
                    if (GdipCreateLineBrushFromRect(&gr, MAKE_ARGB(255, 22, 146, 131),
                                                    COLORREF_TO_ARGB(255, colAccent),
                                                    LinearGradientModeHorizontal, 0, &grad) == 0 && grad) {
                        GdipFillPath(g, (GpBrush *)grad, barPath);
                        GdipDeleteBrush((GpBrush *)grad);
                    }

                    /* Traveling Specular Shimmer Wave while installing */
                    if (animations_enabled() && appearance->visualPermille < 995 && fillW > dipf(24.0f, dpi)) {
                        float waveW = dipf(90.0f, dpi);
                        float travel = (fillW + waveW * 1.6f) * ((float)appearance->shimmerPhase / 1000.0f) - waveW;
                        float sx = max(0.0f, travel);
                        float ex = min(fillW, travel + waveW);
                        if (ex - sx > 4.0f) {
                            aa_round_box(g, sx, 1.0f, ex - sx, (float)h - 2.0f, rad * 0.8f,
                                         MAKE_ARGB(56, 255, 255, 255), 0, 0, 0.0f);
                        }
                    }
                    GdipDeletePath(barPath);
                }
            }
        }
        GdipDeleteGraphics(g);
    }

    BitBlt(targetDc, 0, 0, w, h, memDc, 0, 0, SRCCOPY);
    SelectObject(memDc, oldBmp);
    DeleteObject(memBmp);
    DeleteDC(memDc);
}

static void kick_progress_timer(HWND progress, ProgressAppearance *appearance)
{
    appearance->targetPermille = progress_permille(progress);
    if (!animations_enabled()) {
        appearance->visualPermille = appearance->targetPermille;
        sync_progress_pill_text(appearance);
        InvalidateRect(progress, NULL, FALSE);
        return;
    }
    if (!appearance->timerActive) {
        appearance->timerActive = SetTimer(progress, TimerProgressAnim, 16, NULL) != 0;
    }
}

static LRESULT CALLBACK progress_proc(HWND progress, UINT message, WPARAM wparam, LPARAM lparam,
                                      UINT_PTR id, DWORD_PTR data)
{
    ProgressAppearance *appearance = (ProgressAppearance *)data;
    switch (message) {
    case PBM_SETPOS:
    case PBM_DELTAPOS:
    case PBM_STEPIT:
    case PBM_SETRANGE:
    case PBM_SETRANGE32: {
        LRESULT result = DefSubclassProc(progress, message, wparam, lparam);
        kick_progress_timer(progress, appearance);
        return result;
    }
    case WM_TIMER:
        if (wparam == TimerProgressAnim) {
            int diff = appearance->targetPermille - appearance->visualPermille;
            if (diff != 0) {
                int step = diff / 4;
                if (step == 0) step = (diff > 0) ? 1 : -1;
                appearance->visualPermille += step;
            }
            appearance->shimmerPhase = (appearance->shimmerPhase + 24) % 1000;
            sync_progress_pill_text(appearance);
            InvalidateRect(progress, NULL, FALSE);
            if (diff == 0 && (appearance->visualPermille == 0 || appearance->visualPermille >= 1000)) {
                KillTimer(progress, TimerProgressAnim);
                appearance->timerActive = FALSE;
            }
            return 0;
        }
        break;
    case WM_PAINT:
        if (!high_contrast()) {
            PAINTSTRUCT paint;
            HDC dc = BeginPaint(progress, &paint);
            if (dc) draw_progress(progress, dc, appearance);
            EndPaint(progress, &paint);
            return 0;
        }
        break;
    case WM_PRINTCLIENT:
    case WM_PRINT:
        if (!high_contrast()) {
            draw_progress(progress, (HDC)wparam, appearance);
            return 0;
        }
        break;
    case WM_NCDESTROY:
        if (appearance->timerActive) KillTimer(progress, TimerProgressAnim);
        if (appearance->pillFont) DeleteObject(appearance->pillFont);
        RemoveWindowSubclass(progress, progress_proc, id);
        HeapFree(GetProcessHeap(), 0, appearance);
        break;
    }
    return DefSubclassProc(progress, message, wparam, lparam);
}

#pragma comment(linker, "/EXPORT:ThemeProgress=_ThemeProgress@8")
BOOL WINAPI ThemeProgress(HWND progress, HWND value)
{
    ProgressAppearance *appearance;
    UINT dpi;
    if (!value || GetWindowThreadProcessId(progress, NULL) != GetCurrentThreadId() ||
        GetParent(progress) != GetParent(value)) return FALSE;
    ensure_gdiplus();
    dpi = GetDpiForWindow(progress);
    appearance = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(*appearance));
    if (!appearance) return FALSE;
    appearance->value = value;
    appearance->lastPercent = -1;
    appearance->pillFont = CreateFontW(-dip(12, dpi), 0, 0, 0, FW_BOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                       OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY, DEFAULT_PITCH, L"Segoe UI");
    SetWindowSubclass(value, pill_label_proc, 0, (DWORD_PTR)appearance->pillFont);
    if (!SetWindowSubclass(progress, progress_proc, 0, (DWORD_PTR)appearance)) {
        RemoveWindowSubclass(value, pill_label_proc, 0);
        if (appearance->pillFont) DeleteObject(appearance->pillFont);
        HeapFree(GetProcessHeap(), 0, appearance);
        return FALSE;
    }
    {
        static WCHAR progTip[] = L"当前文件展开与原子完整性校验进度";
        DWORD_PTR tipHwnd = 0;
        if (watch_parent(GetParent(progress), &tipHwnd) && tipHwnd) {
            TOOLINFOW ti = tool(progress, progTip);
            SendMessageW((HWND)tipHwnd, TTM_ADDTOOLW, 0, (LPARAM)&ti);
        }
    }
    kick_progress_timer(progress, appearance);
    return TRUE;
}

/* ============================================================================
   Typography & Error Notice Card Painters
   ============================================================================ */
static int notice_line_length(HDC dc, const WCHAR *text, int length, int width)
{
    SIZE extent;
    int fits = 0, split;
    GetTextExtentExPointW(dc, text, length, width, &fits, NULL, &extent);
    if (fits >= length) return length;
    for (split = fits; split > fits * 2 / 3; --split) {
        WCHAR trailing = text[split - 1];
        if (trailing == L' ' || trailing == L'\\' || trailing == L'/' || trailing == L'-')
            return split;
    }
    if (fits == 0) fits = 1;
    if (IS_HIGH_SURROGATE(text[fits - 1]) && IS_LOW_SURROGATE(text[fits]))
        return fits > 1 ? fits - 1 : 2;
    return fits;
}

static int notice_lines(HDC dc, WCHAR *text, RECT bounds, int lineHeight, BOOL measure)
{
    WCHAR *start = text;
    int lines = 0;
    while (*start) {
        WCHAR *end = start;
        int length;
        RECT row = bounds;
        BOOL more;
        while (*end && *end != L'\r' && *end != L'\n') ++end;
        length = notice_line_length(dc, start, (int)(end - start), bounds.right - bounds.left);
        row.top += lines * lineHeight;
        row.bottom = row.top + lineHeight;
        more = start + length < end || *end != 0;
        ++lines;
        if (!measure) {
            UINT format = DT_SINGLELINE | DT_VCENTER | DT_NOPREFIX;
            if (more && row.bottom + lineHeight > bounds.bottom) {
                DrawTextW(dc, start, -1, &row, format | DT_PATH_ELLIPSIS);
                break;
            }
            DrawTextW(dc, start, length, &row, format);
        }
        start += length;
        while (*start == L' ') ++start;
        if (*start == L'\r') ++start;
        if (*start == L'\n') ++start;
    }
    return lines * lineHeight;
}

static void paint_heading(HWND heading, HDC dc, HFONT latin)
{
    WCHAR text[96];
    int advances[ARRAYSIZE(text)];
    WORD glyphs[ARRAYSIZE(text)];
    int length = GetWindowTextW(heading, text, ARRAYSIZE(text));
    int saved = SaveDC(dc);
    int dpi = (int)GetDpiForWindow(heading);
    HFONT font = (HFONT)SendMessageW(heading, WM_GETFONT, 0, 0);
    RECT bounds;
    int baseline = 0;
    int left = 0;
    if (!saved) return;
    GetClientRect(heading, &bounds);
    if (font) SelectObject(dc, font);
    SetTextColor(dc, colInk);
    SetBkColor(dc, colPaper);
    SetBkMode(dc, TRANSPARENT);
    if (latin) {
        TEXTMETRICW metrics;
        if (!GetTextMetricsW(dc, &metrics)) goto fallback;
        SelectObject(dc, latin);
        if (GetGlyphIndicesW(dc, text, length, glyphs, GGI_MARK_NONEXISTING_GLYPHS) == GDI_ERROR)
            goto fallback;
        baseline = metrics.tmAscent - dip(1, (UINT)dpi);
        SetTextAlign(dc, TA_LEFT | TA_BASELINE);
    }
    ExtTextOutW(dc, 0, 0, ETO_OPAQUE, &bounds, NULL, 0, NULL);
    for (int start = 0, end; start < length; start = end) {
        int width = 0;
        int tracking = MulDiv(start, dpi, 200);
        end = length;
        if (latin) {
            BOOL covered = glyphs[start] != 0xffff;
            end = start + 1;
            while (end < length && (glyphs[end] != 0xffff) == covered) ++end;
            SelectObject(dc, covered ? latin : font);
        }
        for (int i = start; i < end; ++i) {
            SIZE extent;
            int next;
            if (!GetTextExtentPoint32W(dc, text + start, i - start + 1, &extent)) goto fallback;
            next = extent.cx - MulDiv(i + 1, dpi, 200) + tracking;
            advances[i - start] = next - width;
            width = next;
        }
        ExtTextOutW(dc, left, baseline, ETO_CLIPPED, &bounds, text + start, (UINT)(end - start), advances);
        left += width;
    }
    RestoreDC(dc, saved);
    return;
fallback:
    if (font) SelectObject(dc, font);
    SetTextAlign(dc, TA_LEFT | TA_TOP);
    ExtTextOutW(dc, 0, 0, ETO_OPAQUE, &bounds, NULL, 0, NULL);
    DrawTextW(dc, text, length, &bounds, DT_LEFT | DT_TOP | DT_SINGLELINE | DT_NOPREFIX);
    RestoreDC(dc, saved);
}

static BOOL paint_single_line(HDC dc, const RECT *bounds, int lineHeight,
                              const WCHAR *text, int length, HFONT primary, HFONT chinese, COLORREF foreground)
{
    WORD glyphs[160];
    struct { int end, width; } runs[ARRAYSIZE(glyphs)];
    TEXTMETRICW metrics;
    int count = 0, width = 0, baseline, leading;
    int saved;
    BOOL painted = FALSE;
    if (!primary || !chinese || length < 1 || length >= (int)ARRAYSIZE(glyphs)) return FALSE;
    for (int i = 0; i < length; ++i) {
        if (text[i] < L' ' || IS_HIGH_SURROGATE(text[i]) || IS_LOW_SURROGATE(text[i])) return FALSE;
    }
    saved = SaveDC(dc);
    if (!saved) return FALSE;
    SelectObject(dc, primary);
    if (!GetTextMetricsW(dc, &metrics) ||
        GetGlyphIndicesW(dc, text, length, glyphs, GGI_MARK_NONEXISTING_GLYPHS) == GDI_ERROR) goto restore;
    for (int start = 0; start < length;) {
        BOOL fallback = glyphs[start] == 0xffff;
        int end = start + 1;
        SIZE extent;
        while (end < length && (glyphs[end] == 0xffff) == fallback) ++end;
        SelectObject(dc, fallback ? chinese : primary);
        if (!GetTextExtentPoint32W(dc, text + start, end - start, &extent)) goto restore;
        width += extent.cx;
        if (width > bounds->right - bounds->left) goto restore;
        runs[count].end = end;
        runs[count++].width = extent.cx;
        start = end;
    }
    leading = lineHeight - metrics.tmHeight;
    baseline = bounds->top + metrics.tmAscent + max(0, leading) / 2;
    if (baseline + metrics.tmDescent > bounds->bottom) goto restore;
    SetTextAlign(dc, TA_LEFT | TA_BASELINE);
    SetTextColor(dc, foreground);
    SetBkColor(dc, colPaper);
    SetBkMode(dc, TRANSPARENT);
    ExtTextOutW(dc, 0, 0, ETO_OPAQUE, bounds, NULL, 0, NULL);
    width = 0;
    for (int i = 0, start = 0; i < count; ++i) {
        SelectObject(dc, glyphs[start] == 0xffff ? chinese : primary);
        ExtTextOutW(dc, bounds->left + width, baseline, ETO_CLIPPED, bounds,
                    text + start, (UINT)(runs[i].end - start), NULL);
        start = runs[i].end;
        width += runs[i].width;
    }
    painted = TRUE;
restore:
    RestoreDC(dc, saved);
    return painted;
}

static BOOL paint_body(HWND label, HDC dc, HFONT chinese)
{
    WCHAR text[160];
    RECT bounds;
    int length = GetWindowTextLengthW(label);
    HFONT primary = (HFONT)SendMessageW(label, WM_GETFONT, 0, 0);
    if (length < 1 || length >= (int)ARRAYSIZE(text) ||
        GetWindowTextW(label, text, ARRAYSIZE(text)) != length || !GetClientRect(label, &bounds)) return FALSE;
    return paint_single_line(dc, &bounds, MulDiv(217, (int)GetDpiForWindow(label), 960),
                             text, length, primary, chinese, colInkSoft);
}

static BOOL paint_wizard_text(HWND label, HDC dc, UINT_PTR id, HFONT font)
{
    if (id == 0) return paint_body(label, dc, font);
    paint_heading(label, dc, font);
    return TRUE;
}

static LRESULT CALLBACK wizard_text_proc(HWND label, UINT message, WPARAM wparam, LPARAM lparam,
                                         UINT_PTR id, DWORD_PTR data)
{
    switch (message) {
    case WM_PAINT:
        if (!high_contrast()) {
            PAINTSTRUCT paint;
            HDC dc = BeginPaint(label, &paint);
            if (dc && !paint_wizard_text(label, dc, id, (HFONT)data))
                DefSubclassProc(label, WM_PRINTCLIENT, (WPARAM)dc, PRF_CLIENT);
            EndPaint(label, &paint);
            return 0;
        }
        break;
    case WM_PRINT:
    case WM_PRINTCLIENT:
        if (!high_contrast() && paint_wizard_text(label, (HDC)wparam, id, (HFONT)data)) return 0;
        break;
    case WM_NCDESTROY:
        RemoveWindowSubclass(label, wizard_text_proc, id);
        break;
    }
    return DefSubclassProc(label, message, wparam, lparam);
}

static void strip_transparent_exstyle(HWND hwnd)
{
    LONG_PTR ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
    if (ex & WS_EX_TRANSPARENT) {
        SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex & ~(LONG_PTR)WS_EX_TRANSPARENT);
        SetWindowPos(hwnd, NULL, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    }
    InvalidateRect(hwnd, NULL, TRUE);
}

#pragma comment(linker, "/EXPORT:ThemeHeading=_ThemeHeading@8")
BOOL WINAPI ThemeHeading(HWND heading, HFONT latin)
{
    if (GetWindowThreadProcessId(heading, NULL) != GetCurrentThreadId()) return FALSE;
    if (!SetWindowSubclass(heading, wizard_text_proc, 1, (DWORD_PTR)latin)) return FALSE;
    strip_transparent_exstyle(heading);
    return TRUE;
}

#pragma comment(linker, "/EXPORT:ThemeBody=_ThemeBody@8")
BOOL WINAPI ThemeBody(HWND label, HFONT chinese)
{
    if (!chinese || GetWindowThreadProcessId(label, NULL) != GetCurrentThreadId()) return FALSE;
    if (!SetWindowSubclass(label, wizard_text_proc, 0, (DWORD_PTR)chinese)) return FALSE;
    strip_transparent_exstyle(label);
    return TRUE;
}

static int notice_content(HWND notice, HDC dc, UINT dpi, BOOL measure)
{
    RECT bounds;
    WCHAR text[1024];
    HFONT font = (HFONT)SendMessageW(notice, WM_GETFONT, 0, 0);
    int saved = SaveDC(dc);
    int padding = dip(14, dpi);
    int height;
    if (!saved) return 0;
    ensure_gdiplus();
    GetClientRect(notice, &bounds);
    GetWindowTextW(notice, text, ARRAYSIZE(text));
    if (font) SelectObject(dc, font);
    if (!measure) {
        BOOL contrast = high_contrast();
        if (contrast) {
            HBRUSH b = CreateSolidBrush(GetSysColor(COLOR_WINDOW));
            if (b) {
                FillRect(dc, &bounds, b);
                DeleteObject(b);
            }
        } else {
            GpGraphics *g = NULL;
            HBRUSH bg = CreateSolidBrush(colPaper);
            if (bg) {
                FillRect(dc, &bounds, bg);
                DeleteObject(bg);
            }
            if (GdipCreateFromHDC(dc, &g) == 0 && g) {
                GdipSetSmoothingMode(g, SmoothingModeAntiAlias);
                aa_round_box(g, 0.75f, 0.75f, (float)bounds.right - 1.5f, (float)bounds.bottom - 1.5f,
                             dipf(10.0f, dpi), COLORREF_TO_ARGB(255, colDangerBg), 0,
                             MAKE_ARGB(140, 214, 158, 145), dipf(1.0f, dpi));
                GdipDeleteGraphics(g);
            }
        }
        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, contrast ? GetSysColor(COLOR_WINDOWTEXT) : colDangerInk);
    }
    InflateRect(&bounds, -dip(16, dpi), -padding);
    if (!measure) IntersectClipRect(dc, bounds.left, bounds.top, bounds.right, bounds.bottom);
    height = notice_lines(dc, text, bounds, dip(22, dpi), measure);
    RestoreDC(dc, saved);
    return height + padding * 2;
}

static LRESULT CALLBACK notice_proc(HWND notice, UINT message, WPARAM wparam, LPARAM lparam,
                                    UINT_PTR id, DWORD_PTR dpi)
{
    switch (message) {
    case WM_PAINT: {
        PAINTSTRUCT paint;
        HDC dc = BeginPaint(notice, &paint);
        if (dc) notice_content(notice, dc, (UINT)dpi, FALSE);
        EndPaint(notice, &paint);
        return 0;
    }
    case WM_PRINT:
    case WM_PRINTCLIENT:
        notice_content(notice, (HDC)wparam, (UINT)dpi, FALSE);
        return 0;
    case WM_NCDESTROY:
        RemoveWindowSubclass(notice, notice_proc, id);
        break;
    }
    return DefSubclassProc(notice, message, wparam, lparam);
}

#pragma comment(linker, "/EXPORT:ThemeNotice=_ThemeNotice@4")
BOOL WINAPI ThemeNotice(HWND notice)
{
    RECT bounds;
    HDC dc;
    int height;
    UINT dpi = GetDpiForWindow(notice);
    if (GetWindowThreadProcessId(notice, NULL) != GetCurrentThreadId()) return FALSE;
    if (!SetWindowSubclass(notice, notice_proc, 0, dpi)) return FALSE;
    strip_transparent_exstyle(notice);
    GetClientRect(notice, &bounds);
    dc = GetDC(notice);
    if (dc) {
        height = notice_content(notice, dc, dpi, TRUE);
        ReleaseDC(notice, dc);
        if (height > 0 && height < bounds.bottom)
            SetWindowPos(notice, NULL, 0, 0, bounds.right, height, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
    }
    return TRUE;
}
