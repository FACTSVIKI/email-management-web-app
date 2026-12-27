import fs from 'node:fs'
import { bool, int, str } from '../lib/env.ts'

/** How to reach MySQL. Nothing here may load the settings: the setup page asks before there are any. */

const SOCKETS = ['/var/lib/mysql/mysql.sock', '/var/run/mysqld/mysqld.sock', '/run/mysqld/mysqld.sock', '/tmp/mysql.sock']

export function databaseServer(hosted: boolean) {
  const host = str('DB_HOST', '127.0.0.1')
  const local = ['127.0.0.1', '::1', 'localhost'].includes(host)
  return {
    host,
    port: int('DB_PORT', 3306),
    /** Hosting companies often let MySQL users in through this file only. */
    socket: str('DB_SOCKET', hosted && local ? SOCKETS.find((file) => fs.existsSync(file)) : ''),
    ssl: bool('DB_SSL'),
    /**
     * MySQL 8 hands out a key to protect the password with. Nobody can swap it on the same machine;
     * over a network that takes DB_SSL, or saying that the network between the two can be trusted.
     */
    trustServerKey: bool('DB_TRUST_NETWORK', local),
  }
}

export const connectionOptions = ({ host, port, socket, ssl, trustServerKey }: ReturnType<typeof databaseServer>) => ({
  ...(socket ? { socketPath: socket } : { host, port }),
  ...(ssl ? { ssl: { rejectUnauthorized: true } } : { allowPublicKeyRetrieval: trustServerKey }),
})
