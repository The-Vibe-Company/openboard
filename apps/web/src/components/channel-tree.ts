import type { Channel } from "@openboard/contract";

export type ChannelNode = {
  path: string;
  label: string;
  channel?: Channel;
  children: ChannelNode[];
  unread: boolean;
  active: boolean;
};

export function lastSeenIndex(seen: Readonly<Record<string, number | boolean>>, path: string) {
  const index = seen[path];
  return typeof index === "number" && Number.isFinite(index) ? index : 0;
}

export function channelTree(
  channels: readonly Channel[],
  seen: Readonly<Record<string, number | boolean>>,
  selected: string,
) {
  const root: ChannelNode[] = [];
  const paths = new Map<string, ChannelNode>();
  for (const channel of channels) {
    // Keep any remaining path segments together at the maximum tree depth.
    const segments = channel.path.split("/");
    const labels = [...segments.slice(0, 7), segments.slice(7).join("/")].filter(Boolean);
    let path = "";
    let children = root;
    for (const label of labels) {
      path = path ? `${path}/${label}` : label;
      let node = paths.get(path);
      if (!node) {
        node = { path, label, children: [], unread: false, active: false };
        paths.set(path, node);
        children.push(node);
      }
      node.unread ||= channel.path !== selected && (channel.lastIndex ?? 0) > lastSeenIndex(seen, channel.path);
      node.active ||= channel.path === selected;
      if (path === channel.path) node.channel = channel;
      children = node.children;
    }
  }
  return compact(root);
}

function compact(nodes: ChannelNode[]): ChannelNode[] {
  return nodes.map((node) => {
    const children = compact(node.children);
    const child = children[0];
    return !node.channel && children.length === 1 && child
      ? { ...child, label: `${node.label}/${child.label}` }
      : { ...node, children };
  });
}
