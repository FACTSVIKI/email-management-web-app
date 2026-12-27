'use strict'

/** The one page that needs no other file, for when the app itself cannot run. Even a very old Node.js has to understand this. */
module.exports = function (title, paragraphs, refresh) {
  var clean = function (text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;')
  }
  return (
    '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">' +
    (refresh ? '<meta http-equiv="refresh" content="' + refresh + '">' : '') +
    '<title>' + clean(title) + '</title><style>' +
    'html{color-scheme:dark;background:#000;color:#fff;font:17px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}' +
    'body{margin:0;min-height:100vh;display:grid;place-items:center}' +
    'main{box-sizing:border-box;width:min(100%,620px);padding:32px 28px}' +
    'h1{font-size:30px;line-height:1.2;margin:0 0 14px;text-wrap:balance}p{margin:0 0 12px;color:#c9c9cf;overflow-wrap:break-word}' +
    '</style></head><body><main><h1>' + clean(title) + '</h1>' +
    paragraphs.map(function (text) { return '<p>' + clean(text) + '</p>' }).join('') +
    '</main></body></html>'
  )
}
