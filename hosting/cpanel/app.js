// cPanel starts this file. It is written so that even a very old Node.js can read it and say what is wrong.
var version = process.versions.node.split('.').map(Number)

process.chdir(__dirname)
if (version[0] > 20 || (version[0] === 20 && version[1] >= 12)) require('./server/start.cjs')
else
  require('http')
    .createServer(function (_request, response) {
      response.writeHead(503, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
      response.end(
        require('./server/page.cjs')('This site needs a newer Node.js', [
          'It is running with version ' + process.versions.node + '. In cPanel, open Setup Node.js App, edit this application, choose version 24 and save.',
          'If you can not choose a version there, ask your hosting company for Node.js 22 or newer.',
        ]),
      )
    })
    .listen(process.env.PORT || 3000)
