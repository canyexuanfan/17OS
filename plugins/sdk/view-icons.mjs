export const VIEW_ICONS_FILE='host-icons.v1.json'
export const VIEW_ICONS_SCHEMA='s17.desktop.view-icons/1'
export const VIEW_ICON_MAX_PATHS=8
export const VIEW_ICON_MAX_PATH_LENGTH=512

const SVG_PATH_DATA_RE=/^[Mm][MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]{1,511}$/

export function isValidViewIconPath(d){
  return typeof d==='string'&&d.length<=VIEW_ICON_MAX_PATH_LENGTH&&
    d.trim().length>1&&SVG_PATH_DATA_RE.test(d.trim())&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(d)
}

export function isValidViewIconPaths(paths){
  return Array.isArray(paths)&&paths.length>=1&&paths.length<=VIEW_ICON_MAX_PATHS&&
    paths.every(isValidViewIconPath)
}
