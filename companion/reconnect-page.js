// Runs in the reconnect page; the host preload exposes only window.scholarcal.
const reconnect = window.scholarcal?.reconnect
document.getElementById('open').addEventListener('click', () => reconnect?.openDesktop())
document.getElementById('close').addEventListener('click', () => reconnect?.close())
const report = () => reconnect?.resize(Math.ceil(document.querySelector('main').getBoundingClientRect().height))
window.addEventListener('load', report)
