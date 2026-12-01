/*
 * 页面渲染之前先把上次选的浅色 / 深色套上，免得启动时先闪一下另一套。
 * 必须是普通脚本（不能是 type=module，那个会等到页面解析完才跑）；
 * 单独成文件而不是写在 index.html 里，是因为内容安全策略不许内联脚本。
 * 只做这一件事。完整的逻辑在 src/appearance.ts，两边用的 localStorage 键要一致。
 */
;(function () {
  try {
    var theme = localStorage.getItem('gsd.theme')
    if (theme === 'light' || theme === 'dark') {
      document.querySelector('meta[name="color-scheme"]').content = theme
    }
  } catch (e) {
    // localStorage 读不了就先跟随系统，随后 appearance.ts 会从数据库读到正确的
  }
})()
