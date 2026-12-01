/** 把面板样式表装到 document.head，全进程一次。 */
import STYLES from './client.css?raw'

const STYLE_ID = 'dsh-superagent-styles'

/**
 * 样式表挂到 `document.head`，不随组件卸载消失。
 *
 * 曾经用 `<style>{STYLES}</style>` 跟着面板组件渲染，于是进会话（面板卸载）时
 * `.dt-btn` 等规则一起被删掉，会话头里的按钮退回浏览器原生样式——灰底、2px outset、
 * 0 圆角。样式是全局的，本来就该由模块装载负责，不该挂在某个组件的生命周期上。
 */
export function installStyles(): void {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
  const element = document.createElement('style')
  element.id = STYLE_ID
  element.textContent = STYLES
  document.head.append(element)
}
