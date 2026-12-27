/** A full email address. The part after the @ becomes a server name to look up, so nothing else may be in it. */
export const EMAIL = /^[^\s@<>,;:"()[\]\\]+@(?:[\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]{2,}$/u
