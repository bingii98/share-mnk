export {}

declare global {
  interface Window {
    shareMnK: import('../preload/index').ShareMnKApi
  }
}
