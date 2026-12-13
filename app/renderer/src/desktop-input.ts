/**
 * 桌面页的鼠标兜底（12 号分支，ADR-008 第 3 节）：sendInputEvent 在实机上不生效时，主进程改成推坐标（synthetic），
 * 这里按坐标找元素、自己合成事件：
 *   move   elementFromPoint，悬停的元素和它的祖先加上 .gsd-hover（CSS 的 :hover 对合成事件不生效，样式里两个一起写）
 *   down   pointerdown / mousedown
 *   up     pointerup / mouseup；按下和抬起在同一个元素上 → click()（label 会照常勾选框）
 *   leave  去掉 .gsd-hover
 * 合成的事件 isTrusted = false，帧率计数里和真实点击分开数。
 */
const HOVER = 'gsd-hover'

export function startSyntheticPointer(): () => void {
  let hovered: Element[] = []
  let downOn: Element | null = null

  const setHover = (el: Element | null) => {
    const chain: Element[] = []
    for (let e = el; e && e !== document.documentElement; e = e.parentElement) chain.push(e)
    for (const e of hovered) if (!chain.includes(e)) e.classList.remove(HOVER)
    for (const e of chain) e.classList.add(HOVER)
    if (el && hovered[0] !== el) el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
    hovered = chain
  }
  const fire = (el: Element, type: string, x: number, y: number) => {
    const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: type.endsWith('down') ? 1 : 0 }
    el.dispatchEvent(type.startsWith('pointer') ? new PointerEvent(type, { ...init, pointerType: 'mouse', isPrimary: true }) : new MouseEvent(type, init))
  }

  return window.gsd.onDesktop((e) => {
    if (e.kind !== 'pointer') return
    const p = e.event
    if (p.type === 'leave') {
      setHover(null)
      downOn = null
      return
    }
    const el = document.elementFromPoint(p.x, p.y)
    if (p.type === 'move') {
      setHover(el)
      if (el) fire(el, 'mousemove', p.x, p.y)
      return
    }
    if (!el) return
    if (p.type === 'down') {
      downOn = el
      fire(el, 'pointerdown', p.x, p.y)
      fire(el, 'mousedown', p.x, p.y)
      return
    }
    fire(el, 'pointerup', p.x, p.y)
    fire(el, 'mouseup', p.x, p.y)
    if (downOn === el && el instanceof HTMLElement) el.click()
    downOn = null
  })
}
