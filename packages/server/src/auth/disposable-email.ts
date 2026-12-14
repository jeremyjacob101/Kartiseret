// Source: https://github.com/notoow/disposable-email-domain-blocklist/blob/main/data/domains.txt
// Also includes maildrop.cc, maximail.fyi, and sharklasers.com.
const disposableEmailDomains = [
  "10minutemail.com",
  "10minutemail.one",
  "cazlp.com",
  "crazymailing.com",
  "dustbin.one",
  "emailnator.com",
  "gonrr.net",
  "guerrillamail.com",
  "guerrillamail.de",
  "guerrillamail.net",
  "guerrillamail.org",
  "guerrillamailblock.com",
  "jbsze.com",
  "jbsze.net",
  "jetable.org",
  "jjk.app",
  "kjkpc.net",
  "kuku.lu",
  "lisemala.com",
  "maildrop.cc",
  "mailinator.com",
  "maximail.fyi",
  "moakt.com",
  "mohmal.com",
  "nicemail.cc",
  "onldm.net",
  "sharklasers.com",
  "snaper24.com",
  "temp-mail.io",
  "temp-mail.org",
  "temp-mail.sh",
  "tempo.mintraccoon.com",
  "vtmpj.com",
  "vtmpj.net",
  "with.lt",
  "yopmail.com",
];

export function isDisposableEmail(email: string): boolean {
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  return disposableEmailDomains.some(
    (blocked) => domain === blocked || domain.endsWith(`.${blocked}`),
  );
}
