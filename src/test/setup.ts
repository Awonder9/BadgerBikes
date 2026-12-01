import '@testing-library/jest-dom/vitest'

// What jsdom lacks. No media query matches: a phone's layout, in light mode.
window.matchMedia ??= (media: string) => ({ media, matches: false, onchange: null, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {}, dispatchEvent: () => false })
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.open = true
}
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.open = false
}
