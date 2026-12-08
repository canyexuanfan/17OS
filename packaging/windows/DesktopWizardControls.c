#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <commctrl.h>
#include <windowsx.h>

/* Paint only. Keep the system Button class, UIA provider, focus, messages and
   event handlers owned by the original NSIS controls. */

enum { Secondary, Primary, Choice, CaptionClose, CaptionMinimize, CaptionMaximize };
enum { WizardBackId = 3 }; /* NSIS Back control used by ShowDestination. */
enum { CaptionCloseId = 4301, CaptionMinimizeId, CaptionMaximizeId };

typedef struct {
    UINT role;
    BOOL hover;
    HWND tooltip;
    WCHAR tip[128];
} ButtonAppearance;

typedef struct {
    HWND close;
    HWND minimize;
    HWND maximize;
    HWND page;
    BOOL regionReady;
    BOOL maximized;
    HFONT titleFont;
    HFONT titleCjkFont;
    HICON mark;
    UINT dpi;
    WCHAR title[64];
} FrameAppearance;

typedef struct {
    HWND value;
    int percent;
} ProgressAppearance;

static const COLORREF paper = RGB(249, 248, 244);
static const COLORREF raised = RGB(255, 254, 250);
static const COLORREF edge = RGB(213, 218, 215);
static const COLORREF ink = RGB(23, 36, 35);
static const COLORREF accent = RGB(20, 123, 111);
static const COLORREF accentDark = RGB(14, 105, 94);
static const COLORREF wash = RGB(231, 242, 238);
static const COLORREF progressTrack = RGB(223, 232, 226);

static LRESULT CALLBACK frame_proc(HWND, UINT, WPARAM, LPARAM, UINT_PTR, DWORD_PTR);

static int dip(int value, UINT dpi)
{
    return MulDiv(value, (int)dpi, 96);
}

static HICON load_wizard_mark(int size)
{
    /* The reviewed NSIS MUI2 installer stores its product icon in group 103. */
    return (HICON)LoadImageW(GetModuleHandleW(NULL), MAKEINTRESOURCEW(103), IMAGE_ICON, size, size, 0);
}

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
    icon = load_wizard_mark(dip(56, GetDpiForWindow(mark)));
    if (!icon) return FALSE;
    if (!SetWindowSubclass(mark, mark_proc, 0, (DWORD_PTR)icon)) {
        DestroyIcon(icon);
        return FALSE;
    }
    SendMessageW(mark, STM_SETICON, (WPARAM)icon, 0);
    return TRUE;
}

static BOOL high_contrast(void)
{
    HIGHCONTRASTW contrast = {sizeof(contrast), 0, NULL};
    return SystemParametersInfoW(SPI_GETHIGHCONTRAST, sizeof(contrast), &contrast, 0) &&
           (contrast.dwFlags & HCF_HIGHCONTRASTON) != 0;
}

static void round_fill(HDC dc, RECT rect, int radius, int borderWidth, COLORREF fill, COLORREF border)
{
    HBRUSH brush = CreateSolidBrush(fill);
    HPEN pen = CreatePen(PS_SOLID, borderWidth, border);
    if (brush && pen) {
        HGDIOBJ oldBrush = SelectObject(dc, brush);
        HGDIOBJ oldPen = SelectObject(dc, pen);
        RoundRect(dc, rect.left, rect.top, rect.right, rect.bottom, radius * 2, radius * 2);
        SelectObject(dc, oldPen);
        SelectObject(dc, oldBrush);
    }
    if (pen) DeleteObject(pen);
    if (brush) DeleteObject(brush);
}

static BOOL has_action_edges(HWND button, UINT dpi)
{
    HWND parent = GetParent(button);
    int id = GetDlgCtrlID(button);
    return dpi == 144 && (id == IDOK || id == IDCANCEL || id == WizardBackId) &&
           parent == GetAncestor(button, GA_ROOT) && GetWindowSubclass(parent, frame_proc, 0, NULL);
}

static COLORREF action_border(UINT role, BOOL disabled, BOOL highlighted)
{
    return !disabled && (role == Primary || highlighted) ? accent : edge;
}

static BYTE half_covered_channel(BYTE border, BYTE background)
{
    return (BYTE)((border * 127 + 127) / 255 + background * 129 / 256);
}

static void draw_action_edges(HDC dc, RECT bounds, int corner, COLORREF border, BOOL leading)
{
    RECT horizontal, vertical;
    int x = (leading ? bounds.left : bounds.right) - 1;
    int y = (leading ? bounds.top : bounds.bottom) - 1;
    HBRUSH brush = GetStockObject(DC_BRUSH);
    SetDCBrushColor(dc, RGB(half_covered_channel(GetRValue(border), GetRValue(paper)),
                           half_covered_channel(GetGValue(border), GetGValue(paper)),
                           half_covered_channel(GetBValue(border), GetBValue(paper))));
    SetRect(&horizontal, bounds.left + corner, y, bounds.right - corner, y + 1);
    SetRect(&vertical, x, bounds.top + corner, x + 1, bounds.bottom - corner);
    FillRect(dc, &horizontal, brush);
    FillRect(dc, &vertical, brush);
}

static void focus_outline(HDC dc, RECT bounds, UINT dpi, int radius)
{
    HPEN pen = CreatePen(PS_SOLID, dip(2, dpi), accent);
    if (pen) {
        HGDIOBJ brush = SelectObject(dc, GetStockObject(NULL_BRUSH));
        HGDIOBJ previous = SelectObject(dc, pen);
        InflateRect(&bounds, dip(3, dpi), dip(3, dpi));
        RoundRect(dc, bounds.left, bounds.top, bounds.right, bounds.bottom, dip(radius, dpi) * 2, dip(radius, dpi) * 2);
        SelectObject(dc, previous);
        SelectObject(dc, brush);
        DeleteObject(pen);
    }
}

static BOOL focus_visible(HWND control)
{
    return GetFocus() == control && IsWindowEnabled(control) &&
           !(SendMessageW(control, WM_QUERYUISTATE, 0, 0) & UISF_HIDEFOCUS);
}

static void draw_caption_button(HWND button, HDC dc, RECT rect, UINT dpi, COLORREF color, UINT role)
{
    int x = (rect.left + rect.right) / 2;
    int y = (rect.top + rect.bottom) / 2;
    int half = dip(4, dpi);
    HPEN pen = CreatePen(PS_SOLID, dip(1, dpi), color);
    if (pen) {
        HGDIOBJ previous = SelectObject(dc, pen);
        if (role == CaptionClose) {
            MoveToEx(dc, x - half, y - half, NULL);
            LineTo(dc, x + half + 1, y + half + 1);
            MoveToEx(dc, x + half, y - half, NULL);
            LineTo(dc, x - half - 1, y + half + 1);
        } else if (role == CaptionMinimize) {
            MoveToEx(dc, x - half, y + half, NULL);
            LineTo(dc, x + half + 1, y + half);
        } else {
            HGDIOBJ oldBrush = SelectObject(dc, GetStockObject(NULL_BRUSH));
            if (IsZoomed(GetParent(button))) {
                int offset = dip(2, dpi);
                Rectangle(dc, x - half, y - half + offset, x + half - offset + 1, y + half + 1);
                MoveToEx(dc, x - half + offset, y - half + offset, NULL);
                LineTo(dc, x - half + offset, y - half);
                LineTo(dc, x + half, y - half);
                LineTo(dc, x + half, y + half - offset);
                LineTo(dc, x + half - offset, y + half - offset);
            } else {
                Rectangle(dc, x - half, y - half, x + half + 1, y + half + 1);
            }
            SelectObject(dc, oldBrush);
        }
        SelectObject(dc, previous);
        DeleteObject(pen);
    }
}

static void draw_button(const NMCUSTOMDRAW *draw, const ButtonAppearance *appearance)
{
    HWND button = draw->hdr.hwndFrom;
    HDC dc = draw->hdc;
    RECT rect = draw->rc;
    BOOL disabled = !IsWindowEnabled(button);
    BOOL pressed = !disabled && (SendMessageW(button, BM_GETSTATE, 0, 0) & BST_PUSHED) != 0;
    BOOL highlighted = !disabled && (appearance->hover || pressed);
    UINT dpi = GetDpiForWindow(button);
    int saved = SaveDC(dc);
    COLORREF foreground = disabled ? RGB(89, 102, 99) : ink;
    WCHAR text[128];
    HFONT font;
    UINT alignment = DT_CENTER;
    HBRUSH background;

    if (!saved) return;
    background = CreateSolidBrush(paper);
    if (background) {
        FillRect(dc, &rect, background);
        DeleteObject(background);
    }

    if (appearance->role >= CaptionClose) {
        if (disabled || highlighted) {
            COLORREF fill = disabled ? RGB(237, 236, 231) : wash;
            round_fill(dc, rect, dip(6, dpi), 1, fill, fill);
        }
        draw_caption_button(button, dc, rect, dpi, foreground, appearance->role);
        RestoreDC(dc, saved);
        return;
    }

    if (appearance->role == Choice) {
        int side = dip(16, dpi);
        RECT check;
        BOOL checked = SendMessageW(button, BM_GETCHECK, 0, 0) == BST_CHECKED;
        if (highlighted) round_fill(dc, rect, dip(6, dpi), 1, wash, wash);
        check.left = rect.left + dip(10, dpi);
        check.top = rect.top + (rect.bottom - rect.top - side) / 2;
        check.right = check.left + side;
        check.bottom = check.top + side;
        round_fill(dc, check, dip(2, dpi), dip(1, dpi),
                   checked ? accent : RGB(255, 255, 255), checked ? accent : RGB(118, 118, 118));
        if (focus_visible(button)) focus_outline(dc, check, dpi, 3);
        if (checked) {
            HPEN tick = CreatePen(PS_SOLID, dip(2, dpi), RGB(255, 255, 255));
            if (tick) {
                HGDIOBJ former = SelectObject(dc, tick);
                MoveToEx(dc, check.left + dip(4, dpi), check.top + dip(8, dpi), NULL);
                LineTo(dc, check.left + dip(7, dpi), check.top + dip(11, dpi));
                LineTo(dc, check.left + dip(12, dpi), check.top + dip(5, dpi));
                SelectObject(dc, former);
                DeleteObject(tick);
            }
        }
        /* Round the window's text edge against the actual 33 DIP row origin. */
        rect.left += dip(68, dpi) - dip(33, dpi);
        rect.right -= dip(10, dpi);
        alignment = DT_LEFT;
    } else {
        COLORREF fill = disabled ? RGB(237, 236, 231) : highlighted ? wash : raised;
        COLORREF border = action_border(appearance->role, disabled, highlighted);
        if (!disabled && appearance->role == Primary) {
            fill = highlighted ? accentDark : accent;
            foreground = RGB(255, 255, 255);
        }
        round_fill(dc, rect, dip(6, dpi), dip(1, dpi), fill, border);
        if (has_action_edges(button, dpi)) draw_action_edges(dc, rect, dip(6, dpi), border, FALSE);
        if (GetParent(button) == GetAncestor(button, GA_ROOT)) {
            /* Keep the measured label baseline as the 338.5 DIP frame snaps to pixels. */
            int labelOffset = dip(339, dpi) - MulDiv(677, dpi, 192);
            OffsetRect(&rect, 0, labelOffset);
        }
        rect.left += dip(4, dpi);
        rect.right -= dip(4, dpi);
    }

    font = (HFONT)SendMessageW(button, WM_GETFONT, 0, 0);
    if (font) SelectObject(dc, font);
    SetBkMode(dc, TRANSPARENT);
    SetTextColor(dc, foreground);
    GetWindowTextW(button, text, ARRAYSIZE(text));
    DrawTextW(dc, text, -1, &rect, alignment | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
    RestoreDC(dc, saved);
}

static LRESULT CALLBACK button_proc(HWND, UINT, WPARAM, LPARAM, UINT_PTR, DWORD_PTR);
static LRESULT CALLBACK path_proc(HWND, UINT, WPARAM, LPARAM, UINT_PTR, DWORD_PTR);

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
    RECT rect = child_bounds(parent, control);
    UINT dpi = GetDpiForWindow(control);
    InflateRect(&rect, dip(5, dpi), dip(5, dpi));
    InvalidateRect(parent, &rect, TRUE);
}

static void redraw_action_margin(HWND button)
{
    if (has_action_edges(button, GetDpiForWindow(button))) redraw_focus_margin(button);
}

static void draw_parent_focus(HWND parent, HDC dc)
{
    HWND control = GetFocus();
    DWORD_PTR data;
    if (!control || GetParent(control) != parent || !focus_visible(control) || high_contrast()) return;
    if ((GetWindowSubclass(control, button_proc, 0, &data) && ((ButtonAppearance *)data)->role != Choice) ||
        GetWindowSubclass(control, path_proc, 0, NULL))
        focus_outline(dc, child_bounds(parent, control), GetDpiForWindow(control), 8);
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

static LRESULT CALLBACK button_proc(HWND button, UINT message, WPARAM wparam, LPARAM lparam,
                                    UINT_PTR id, DWORD_PTR data)
{
    ButtonAppearance *appearance = (ButtonAppearance *)data;
    BOOL repaintMargin = message == WM_ENABLE || message == WM_SHOWWINDOW || message == BM_SETSTATE ||
        message == WM_LBUTTONDOWN || message == WM_LBUTTONUP || message == WM_CAPTURECHANGED ||
        ((message == WM_KEYDOWN || message == WM_KEYUP) && wparam == VK_SPACE);
    if (message == WM_MOUSEMOVE && !appearance->hover && IsWindowEnabled(button)) {
        TRACKMOUSEEVENT track = {sizeof(track), TME_LEAVE, button, 0};
        appearance->hover = TrackMouseEvent(&track);
        InvalidateRect(button, NULL, FALSE);
        repaintMargin = appearance->hover;
    } else if (message == WM_MOUSELEAVE || (message == WM_ENABLE && !wparam) ||
               (message == WM_SHOWWINDOW && !wparam)) {
        appearance->hover = FALSE;
        InvalidateRect(button, NULL, FALSE);
        repaintMargin = TRUE;
    } else if (message == WM_SETFOCUS || message == WM_KILLFOCUS || message == WM_UPDATEUISTATE) {
        if (appearance->role == Choice) InvalidateRect(button, NULL, FALSE);
        else redraw_focus_margin(button);
    } else if (message == WM_NCDESTROY) {
        TOOLINFOW info = tool(button, NULL);
        RemoveWindowSubclass(button, button_proc, id);
        if (IsWindow(appearance->tooltip))
            SendMessageW(appearance->tooltip, TTM_DELTOOLW, 0, (LPARAM)&info);
        HeapFree(GetProcessHeap(), 0, appearance);
    }
    if (repaintMargin) redraw_action_margin(button);
    return DefSubclassProc(button, message, wparam, lparam);
}

/* NSIS invokes a Unicode stdcall symbol by its public name. */
#pragma comment(linker, "/EXPORT:ThemeControl=_ThemeControl@12")
BOOL WINAPI ThemeControl(HWND button, UINT role, LPCWSTR tooltipText)
{
    HWND parent;
    DWORD_PTR parentData, buttonData;
    ButtonAppearance *appearance;
    TOOLINFOW info;
    if (role > CaptionMaximize || GetWindowThreadProcessId(button, NULL) != GetCurrentThreadId())
        return FALSE;
    parent = GetParent(button);
    if (!parent) return FALSE;
    if (GetWindowSubclass(button, button_proc, 0, &buttonData)) {
        appearance = (ButtonAppearance *)buttonData;
        appearance->role = role;
        lstrcpynW(appearance->tip, tooltipText, ARRAYSIZE(appearance->tip));
        info = tool(button, appearance->tip);
        if (appearance->tooltip)
            SendMessageW(appearance->tooltip, TTM_UPDATETIPTEXTW, 0, (LPARAM)&info);
        InvalidateRect(button, NULL, FALSE);
        redraw_action_margin(button);
        return TRUE;
    }

    if (!watch_parent(parent, &parentData)) return FALSE;
    appearance = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(*appearance));
    if (!appearance) return FALSE;
    appearance->role = role;
    appearance->tooltip = (HWND)parentData;
    lstrcpynW(appearance->tip, tooltipText, ARRAYSIZE(appearance->tip));
    if (!SetWindowSubclass(button, button_proc, 0, (DWORD_PTR)appearance)) {
        HeapFree(GetProcessHeap(), 0, appearance);
        return FALSE;
    }
    info = tool(button, appearance->tip);
    if (appearance->tooltip)
        SendMessageW(appearance->tooltip, TTM_ADDTOOLW, 0, (LPARAM)&info);
    InvalidateRect(button, NULL, FALSE);
    redraw_action_margin(button);
    return TRUE;
}

static BYTE rule_channel(BYTE foreground, BYTE background, UINT coverage)
{
    return (BYTE)(foreground * coverage / 256 + background * (256 - coverage) / 256);
}

static void frame_rule(HDC dc, RECT line, UINT dpi, BOOL fractionalTop)
{
    HBRUSH brush = GetStockObject(DC_BRUSH);
    UINT coverage = (dpi % 96) * 256 / 96;
    if (coverage) {
        RECT fragment = line;
        if (fractionalTop) {
            fragment.bottom = ++line.top;
        } else {
            fragment.top = --line.bottom;
        }
        SetDCBrushColor(dc, RGB(rule_channel(GetRValue(edge), GetRValue(paper), coverage),
                               rule_channel(GetGValue(edge), GetGValue(paper), coverage),
                               rule_channel(GetBValue(edge), GetBValue(paper), coverage)));
        FillRect(dc, &fragment, brush);
    }
    SetDCBrushColor(dc, edge);
    FillRect(dc, &line, brush);
}

static BOOL paint_single_line(HDC dc, const RECT *bounds, int lineHeight,
                              const WCHAR *text, int length, HFONT primary, HFONT chinese, COLORREF foreground);

static void draw_frame_action_edges(HWND window, HDC dc, UINT dpi)
{
    static const int actionIds[] = {IDOK, IDCANCEL, WizardBackId};
    if (dpi != 144 || high_contrast()) return;
    for (UINT i = 0; i < ARRAYSIZE(actionIds); ++i) {
        HWND button = GetDlgItem(window, actionIds[i]);
        DWORD_PTR data;
        BOOL disabled, highlighted;
        const ButtonAppearance *appearance;
        if (!button || !IsWindowVisible(button) || !GetWindowSubclass(button, button_proc, 0, &data)) continue;
        appearance = (const ButtonAppearance *)data;
        if (appearance->role > Primary) continue;
        disabled = !IsWindowEnabled(button);
        highlighted = !disabled && (appearance->hover || (SendMessageW(button, BM_GETSTATE, 0, 0) & BST_PUSHED));
        draw_action_edges(dc, child_bounds(window, button), dip(6, dpi),
                          action_border(appearance->role, disabled, highlighted), TRUE);
    }
}

static void paint_frame(HWND window, HDC dc, const FrameAppearance *frame)
{
    RECT bounds, title, rule;
    UINT dpi = frame->dpi;
    int width = dip(20, dpi);
    int ruleHeight = (int)((dpi + 95) / 96);
    int lineHeight = MulDiv(217, dpi, 960);
    int titleTop = MulDiv(341, dpi, 3072);
    int saved = SaveDC(dc);
    if (!saved) return;
    GetClientRect(window, &bounds);
    round_fill(dc, bounds, frame->maximized ? 0 : dip(9, dpi), dip(1, dpi), paper, RGB(186, 197, 192));
    SetRect(&rule, dip(1, dpi), dip(43, dpi) - ruleHeight, bounds.right - dip(1, dpi), dip(43, dpi));
    frame_rule(dc, rule, dpi, TRUE);
    OffsetRect(&rule, 0, bounds.bottom - dip(388, dpi) + dip(323, dpi) - rule.top);
    frame_rule(dc, rule, dpi, FALSE);
    if (frame->mark)
        DrawIconEx(dc, dip(15, dpi), dip(12, dpi), frame->mark, width, width, 0, NULL, DI_NORMAL);
    /* The reference has a 21.7 DIP line box at 10.65625 DIP. */
    SetRect(&title, dip(44, dpi), titleTop, bounds.right - dip(113, dpi), titleTop + lineHeight);
    if (!paint_single_line(dc, &title, lineHeight, frame->title, lstrlenW(frame->title),
                           frame->titleFont, frame->titleCjkFont, ink)) {
        title.top = dip(1, dpi);
        title.bottom = dip(43, dpi);
        SelectObject(dc, frame->titleFont);
        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, ink);
        DrawTextW(dc, frame->title, -1, &title,
                  DT_LEFT | DT_VCENTER | DT_SINGLELINE | DT_NOPREFIX | DT_END_ELLIPSIS);
    }
    draw_frame_action_edges(window, dc, dpi);
    draw_parent_focus(window, dc);
    RestoreDC(dc, saved);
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
    const int baseWidth = dip(632, dpi);
    const int baseHeight = dip(388, dpi);
    const int inset = dip(1, dpi);
    const int top = dip(43, dpi);
    int dx, dy;
    if (!GetClientRect(window, &client)) return;
    dx = max(0, client.right - baseWidth);
    dy = max(0, client.bottom - baseHeight);

    SetWindowPos(frame->minimize, HWND_TOP, client.right - dip(109, dpi), dip(8, dpi),
                 dip(29, dpi), dip(28, dpi), SWP_NOACTIVATE | SWP_SHOWWINDOW);
    SetWindowPos(frame->maximize, HWND_TOP, client.right - dip(77, dpi), dip(8, dpi),
                 dip(29, dpi), dip(28, dpi), SWP_NOACTIVATE | SWP_SHOWWINDOW);
    SetWindowPos(frame->close, HWND_TOP, client.right - dip(45, dpi), dip(8, dpi),
                 dip(29, dpi), dip(28, dpi), SWP_NOACTIVATE | SWP_SHOWWINDOW);
    if (frame->page && GetParent(frame->page) == window)
        SetWindowPos(frame->page, NULL, inset + dx / 2, top + dy / 2, baseWidth - inset * 2,
                     dip(323, dpi) - top, SWP_NOZORDER | SWP_NOACTIVATE);
    for (int id = IDOK; id <= 3; ++id) {
        HWND button = GetDlgItem(window, id);
        if (button) SetWindowPos(button, NULL, dx + dip(id == IDOK ? 537 : 453, dpi),
                         dy + MulDiv(677, dpi, 192), 0, 0, SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
    }

    if (!frame->regionReady || frame->maximized != maximized) {
        LPCWSTR label = maximized ? L"还原安装向导" : L"最大化安装向导";
        frame->regionReady = TRUE;
        frame->maximized = maximized;
        SetWindowTextW(frame->maximize, label);
        ThemeControl(frame->maximize, CaptionMaximize, label);
        if (maximized) {
            SetWindowRgn(window, NULL, TRUE);
        } else {
            int radius = dip(9, dpi) * 2;
            HRGN shape = CreateRoundRectRgn(0, 0, client.right + 1, client.bottom + 1, radius, radius);
            if (shape && !SetWindowRgn(window, shape, TRUE)) DeleteObject(shape);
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
    case WM_NCHITTEST: {
        POINT point = {GET_X_LPARAM(lparam), GET_Y_LPARAM(lparam)};
        RECT area;
        ScreenToClient(window, &point);
        GetClientRect(window, &area);
        if (PtInRect(&area, point) && point.y < dip(43, frame->dpi) &&
            point.x < area.right - dip(113, frame->dpi)) return HTCAPTION;
        return HTCLIENT;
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
        DeleteObject(frame->titleFont);
        if (frame->mark) DestroyIcon(frame->mark);
        HeapFree(GetProcessHeap(), 0, frame);
        break;
    }
    return DefSubclassProc(window, message, wparam, lparam);
}

static BOOL configure_window_styles(HWND window, BOOL decorated)
{
    LONG_PTR style = GetWindowLongPtrW(window, GWL_STYLE);
    LONG_PTR desired = style | WS_MINIMIZEBOX | WS_MAXIMIZEBOX;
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
    if (!cancel || GetWindowThreadProcessId(window, NULL) != GetCurrentThreadId()) return FALSE;
    if (high_contrast()) {
        if (configure_window_styles(window, TRUE))
            SetWindowPos(window, NULL, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
        return FALSE;
    }
    if (GetWindowSubclass(window, frame_proc, 0, &existing)) return TRUE;
    frame = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(*frame));
    if (!frame) return FALSE;
    frame->dpi = GetDpiForWindow(window);
    lstrcpynW(frame->title, title, ARRAYSIZE(frame->title));
    frame->titleCjkFont = titleCjkFont; /* Owned by the installer through .onGUIEnd. */
    frame->titleFont = CreateFontW(-dip(14, frame->dpi), 0, 0, 0, FW_NORMAL, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
                                   OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS, CLEARTYPE_QUALITY,
                                   DEFAULT_PITCH, L"Segoe UI Semibold");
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
        if (frame->close) DestroyWindow(frame->close);
        if (frame->minimize) DestroyWindow(frame->minimize);
        if (frame->maximize) DestroyWindow(frame->maximize);
        if (frame->titleFont) DeleteObject(frame->titleFont);
        if (frame->mark) DestroyIcon(frame->mark);
        HeapFree(GetProcessHeap(), 0, frame);
        return FALSE;
    }
    SetWindowPos(window, NULL, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    position_frame(window, frame, IsZoomed(window));
    return TRUE;
}

static void draw_path_frame(HWND path, HDC dc)
{
    RECT window, client;
    POINT origin = {0, 0};
    UINT dpi = GetDpiForWindow(path);
    int saved = SaveDC(dc);
    if (!saved) return;
    GetWindowRect(path, &window);
    ClientToScreen(path, &origin);
    GetClientRect(path, &client);
    OffsetRect(&client, origin.x - window.left, origin.y - window.top);
    ExcludeClipRect(dc, client.left, client.top, client.right, client.bottom);
    OffsetRect(&window, -window.left, -window.top);
    round_fill(dc, window, dip(6, dpi), dip(1, dpi), raised, edge);
    RestoreDC(dc, saved);
}

static LRESULT CALLBACK path_proc(HWND path, UINT message, WPARAM wparam, LPARAM lparam, UINT_PTR id, DWORD_PTR data)
{
    if (!data && message != WM_NCDESTROY) return DefSubclassProc(path, message, wparam, lparam);
    switch (message) {
    case WM_NCCALCSIZE:
        InflateRect((RECT *)lparam, -dip(1, (UINT)data), -dip(7, (UINT)data));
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
    case WM_SETFOCUS:
    case WM_KILLFOCUS:
    case WM_UPDATEUISTATE:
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
    static WCHAR tooltipText[] = L"最终安装路径";
    DWORD_PTR tooltip;
    UINT dpi = GetDpiForWindow(path);
    if (GetWindowThreadProcessId(path, NULL) != GetCurrentThreadId()) return FALSE;
    if (high_contrast()) dpi = 0;
    if (!SetWindowSubclass(path, path_proc, 0, dpi)) return FALSE;
    if (watch_parent(GetParent(path), &tooltip) && tooltip) {
        TOOLINFOW info = tool(path, tooltipText);
        SendMessageW((HWND)tooltip, TTM_ADDTOOLW, 0, (LPARAM)&info);
    }
    if (!dpi) return TRUE;
    SendMessageW(path, EM_SETMARGINS, EC_LEFTMARGIN | EC_RIGHTMARGIN, MAKELPARAM(dip(9, dpi), dip(9, dpi)));
    SetWindowPos(path, NULL, 0, 0, 0, 0, SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED);
    return TRUE;
}

static int progress_percent(HWND progress)
{
    PBRANGE range = {0};
    int value = (int)SendMessageW(progress, PBM_GETPOS, 0, 0);
    SendMessageW(progress, PBM_GETRANGE, FALSE, (LPARAM)&range);
    if (range.iHigh <= range.iLow || value <= range.iLow) return 0;
    if (value >= range.iHigh) return 100;
    return (int)(((LONGLONG)value - range.iLow) * 100 / ((LONGLONG)range.iHigh - range.iLow));
}

static void update_progress_value(HWND progress, ProgressAppearance *appearance)
{
    int percent = progress_percent(progress);
    if (percent != appearance->percent) {
        WCHAR value[5];
        wsprintfW(value, L"%d%%", percent);
        SetWindowTextW(appearance->value, value);
        appearance->percent = percent;
    }
}

static void draw_progress(HWND progress, HDC dc)
{
    RECT bounds;
    int saved = SaveDC(dc);
    int radius = dip(4, GetDpiForWindow(progress));
    int percent = progress_percent(progress);
    if (!saved) return;
    GetClientRect(progress, &bounds);
    if (percent < 100)
        round_fill(dc, bounds, radius, 1, progressTrack, progressTrack);
    /* Use the track's painted shape for the fill, including its last pixel row. */
    if (percent > 0) {
        int filledRight = bounds.left + MulDiv(bounds.right - bounds.left, percent, 100);
        if (IntersectClipRect(dc, bounds.left, bounds.top, filledRight, bounds.bottom) > NULLREGION)
            round_fill(dc, bounds, radius, 1, accent, accent);
    }
    RestoreDC(dc, saved);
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
        update_progress_value(progress, appearance);
        return result;
    }
    case WM_PAINT:
        if (!high_contrast()) {
            PAINTSTRUCT paint;
            HDC dc = BeginPaint(progress, &paint);
            if (dc) draw_progress(progress, dc);
            EndPaint(progress, &paint);
            return 0;
        }
        break;
    case WM_PRINTCLIENT:
    case WM_PRINT:
        if (!high_contrast()) {
            draw_progress(progress, (HDC)wparam);
            return 0;
        }
        break;
    case WM_NCDESTROY:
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
    if (!value || GetWindowThreadProcessId(progress, NULL) != GetCurrentThreadId() ||
        GetParent(progress) != GetParent(value)) return FALSE;
    appearance = HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof(*appearance));
    if (!appearance) return FALSE;
    appearance->value = value;
    appearance->percent = -1;
    if (!SetWindowSubclass(progress, progress_proc, 0, (DWORD_PTR)appearance)) {
        HeapFree(GetProcessHeap(), 0, appearance);
        return FALSE;
    }
    update_progress_value(progress, appearance);
    return TRUE;
}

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
    WCHAR text[64];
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
    SetTextColor(dc, ink);
    SetBkColor(dc, paper);
    SetBkMode(dc, TRANSPARENT);
    if (latin) {
        TEXTMETRICW metrics;
        if (!GetTextMetricsW(dc, &metrics)) goto fallback;
        SelectObject(dc, latin);
        if (GetGlyphIndicesW(dc, text, length, glyphs, GGI_MARK_NONEXISTING_GLYPHS) == GDI_ERROR)
            goto fallback;
        /* The reference text box starts 1 DIP above the welcome line box. */
        baseline = metrics.tmAscent - dip(1, dpi);
        SetTextAlign(dc, TA_LEFT | TA_BASELINE);
    }
    ExtTextOutW(dc, 0, 0, ETO_OPAQUE, &bounds, NULL, 0, NULL);
    /* The approved 24 DIP heading uses -0.02 em tracking. Round the
       cumulative advance so fractional spacing is not lost per glyph. */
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
    WORD glyphs[128];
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
    SetBkColor(dc, paper);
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
    WCHAR text[128];
    RECT bounds;
    int length = GetWindowTextLengthW(label);
    HFONT primary = (HFONT)SendMessageW(label, WM_GETFONT, 0, 0);
    if (length < 1 || length >= (int)ARRAYSIZE(text) ||
        GetWindowTextW(label, text, ARRAYSIZE(text)) != length || !GetClientRect(label, &bounds)) return FALSE;
    return paint_single_line(dc, &bounds, MulDiv(217, (int)GetDpiForWindow(label), 960),
                             text, length, primary, chinese, RGB(80, 97, 95));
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

#pragma comment(linker, "/EXPORT:ThemeHeading=_ThemeHeading@8")
BOOL WINAPI ThemeHeading(HWND heading, HFONT latin)
{
    if (GetWindowThreadProcessId(heading, NULL) != GetCurrentThreadId()) return FALSE;
    return SetWindowSubclass(heading, wizard_text_proc, 1, (DWORD_PTR)latin);
}

#pragma comment(linker, "/EXPORT:ThemeBody=_ThemeBody@8")
BOOL WINAPI ThemeBody(HWND label, HFONT chinese)
{
    if (!chinese || GetWindowThreadProcessId(label, NULL) != GetCurrentThreadId()) return FALSE;
    return SetWindowSubclass(label, wizard_text_proc, 0, (DWORD_PTR)chinese);
}

static int notice_content(HWND notice, HDC dc, UINT dpi, BOOL measure)
{
    RECT bounds;
    WCHAR text[1024];
    HFONT font = (HFONT)SendMessageW(notice, WM_GETFONT, 0, 0);
    int saved = SaveDC(dc);
    int padding = dip(11, dpi);
    int height;
    if (!saved) return 0;
    GetClientRect(notice, &bounds);
    GetWindowTextW(notice, text, ARRAYSIZE(text));
    if (font) SelectObject(dc, font);
    if (!measure) {
        BOOL contrast = high_contrast();
        COLORREF fill = contrast ? GetSysColor(COLOR_WINDOW) : RGB(248, 236, 231);
        round_fill(dc, bounds, dip(6, dpi), 1, fill, fill);
        SetBkMode(dc, TRANSPARENT);
        SetTextColor(dc, contrast ? GetSysColor(COLOR_WINDOWTEXT) : RGB(134, 57, 45));
    }
    InflateRect(&bounds, -dip(12, dpi), -padding);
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
