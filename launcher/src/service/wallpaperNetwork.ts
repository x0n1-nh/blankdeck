// Q65B fork: where the on-TV service may connect when it downloads a wallpaper from a web address.
// The user types the address, but redirects and DNS answers come from other machines, so only public
// internet destinations are allowed. Every other address range is refused, including the TV itself, and so is
// the home network's own public IPv6 range.
// Not blocked, because the TV cannot tell them from the rest of the internet: the router's public IPv4 address
// (behind NAT the TV does not know it, and a name can point to it), which can also reach LAN services forwarded
// on ports 80/443 such as a NAS or camera; the router's own IPv6 address; and other /64 networks of the same
// home prefix (guest network, other VLANs). A server could redirect the TV there on ports 80/443. The TV sends a
// GET without cookies or credentials and keeps the reply only if it is a picture, and only for an address the
// user typed.
import * as dns from "dns";
import * as os from "os";

export interface ResolvedAddress {
  readonly address: string;
  readonly family: number;
}
export interface DownloadPolicy {
  allowAddress(address: string, family: number): boolean;
  allowPort(port: number): boolean;
  resolve(hostname: string, done: (error: unknown, addresses: readonly ResolvedAddress[]) => void): void;
}

const WEB_PORTS = [80, 443];
// IPv4 ranges that are not public unicast destinations, as [first address, prefix length].
const BLOCKED_IPV4: readonly (readonly [string, number])[] = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
];

const ipv4Value = (address: string): number | null => {
  const parts = /^([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})\.([0-9]{1,3})$/.exec(address);
  if (!parts) {
    return null;
  }
  let value = 0;
  for (let index = 1; index <= 4; index++) {
    const part = Number(parts[index]);
    if (part > 255) {
      return null;
    }
    value = value * 256 + part;
  }
  return value;
};

const isPublicIpv4 = (address: string) => {
  const value = ipv4Value(address);
  return (
    value !== null &&
    BLOCKED_IPV4.every(([first, prefix]) => {
      const size = Math.pow(2, 32 - prefix);
      return Math.floor(value / size) !== Math.floor((ipv4Value(first) as number) / size);
    })
  );
};

// IPv6 is allowed only inside global unicast (2000::/3), without the tunnel ranges that can carry a
// private IPv4 address (6to4, Teredo and the rest of 2001::/23) and without documentation addresses.
const isPublicIpv6 = (address: string) => {
  const groups = address.toLowerCase().split(":");
  const first = parseInt(groups[0], 16);
  if (!(first >= 0x2000 && first <= 0x3fff) || first === 0x2002) {
    return false;
  }
  const second = groups[1] ? parseInt(groups[1], 16) : 0;
  return !(first === 0x2001 && (second < 0x0200 || second === 0x0db8));
};

export const isPublicAddress = (address: string, family: number) =>
  family === 6 ? isPublicIpv6(address) : family === 4 && isPublicIpv4(address);

const IPV6_GROUPS = 8;
// Devices in a home network share the first 64 bits of their global IPv6 addresses.
const HOME_PREFIX_GROUPS = 4;
const IPV4_TAIL_GROUPS = 2;

// The first groups of an IPv6 address as numbers, or null when it cannot be read.
const ipv6Prefix = (address: string): number[] | null => {
  const halves = address.toLowerCase().split("::");
  if (halves.length > 2) {
    return null;
  }
  const groups = (text: string) => (text ? text.split(":") : []);
  const width = (parts: string[]) =>
    parts.reduce((total, part) => total + (part.indexOf(".") >= 0 ? IPV4_TAIL_GROUPS : 1), 0);
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  const missing = IPV6_GROUPS - width(head) - width(tail);
  if (missing < 0 || (halves.length === 1 && missing !== 0)) {
    return null;
  }
  const all = head.slice();
  for (let index = 0; index < missing; index++) {
    all.push("0");
  }
  const prefix = all.concat(tail).slice(0, HOME_PREFIX_GROUPS);
  return prefix.every((part) => /^[0-9a-f]{1,4}$/.test(part)) ? prefix.map((part) => parseInt(part, 16)) : null;
};
const sameHomePrefix = (left: string, right: string) => {
  const a = ipv6Prefix(left);
  const b = ipv6Prefix(right);
  return !!a && !!b && a.every((group, index) => group === b[index]);
};

type InterfaceList = Record<
  string,
  readonly { readonly address: string; readonly family: string | number }[] | undefined
>;

// The TV's own addresses from os.networkInterfaces(). Node reports the family as "IPv4"/"IPv6" or as 4/6.
export const interfaceAddresses = (interfaces: InterfaceList): ResolvedAddress[] => {
  const found: ResolvedAddress[] = [];
  Object.keys(interfaces).forEach((name) =>
    (interfaces[name] || []).forEach((item) =>
      found.push({ address: item.address.split("%")[0], family: item.family === 6 || item.family === "IPv6" ? 6 : 4 }),
    ),
  );
  return found;
};

export const isOwnNetworkAddress = (address: string, family: number, own: readonly ResolvedAddress[]) =>
  own.some(
    (item) =>
      item.family === family && (family === 6 ? sameHomePrefix(item.address, address) : item.address === address),
  );

// Reads the TV's addresses for every check, because they change with the network. If they cannot be read, the
// public-address rule still applies on its own.
export const createDownloadPolicy = (ownAddresses: () => readonly ResolvedAddress[]): DownloadPolicy => {
  const own = () => {
    try {
      return ownAddresses();
    } catch {
      return [];
    }
  };
  return {
    allowAddress: (address, family) => isPublicAddress(address, family) && !isOwnNetworkAddress(address, family, own()),
    allowPort: (port) => WEB_PORTS.indexOf(port) >= 0,
    resolve: (hostname, done) => {
      dns.lookup(hostname, { all: true }, (error, addresses) => done(error, addresses || []));
    },
  };
};

export const PUBLIC_DOWNLOAD_POLICY = createDownloadPolicy(() => interfaceAddresses(os.networkInterfaces()));
