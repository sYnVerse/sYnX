export type El = { type: unknown; props: Record<string, unknown>; key?: unknown };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function invokeProp(el: El | null | undefined, prop: string, ...args: unknown[]): unknown {
  const fn = el?.props[prop];
  if (typeof fn !== 'function') {
    throw new Error(`Expected prop "${prop}" to be a function`);
  }
  return Reflect.apply(fn, undefined, args);
}

function isEl(node: unknown): node is El {
  return isRecord(node) && 'type' in node && isRecord(node.props);
}

function hasProps(node: unknown): node is { props: Record<string, unknown> } {
  return isRecord(node) && isRecord(node.props);
}

export function findFirst(node: unknown, predicate: (el: El) => boolean): El | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findFirst(child, predicate);
      if (found) return found;
    }
    return null;
  }
  if (!isEl(node)) return null;
  if (predicate(node)) return node;
  return findFirst(node.props.children, predicate);
}

export function findAll(node: unknown, predicate: (el: El) => boolean, acc: El[] = []): El[] {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, acc);
    return acc;
  }
  if (!isEl(node)) return acc;
  if (predicate(node)) acc.push(node);
  findAll(node.props.children, predicate, acc);
  return acc;
}

export function collectText(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (hasProps(node)) {
    return collectText(node.props.children);
  }
  return '';
}

export function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    const merged: Record<string, unknown> = {};
    for (const entry of style) {
      Object.assign(merged, flattenStyle(entry));
    }
    return merged;
  }
  if (isRecord(style)) {
    return style;
  }
  return {};
}

/**
 * Recursively invokes function components in a lightweight JSX tree so
 * assertions can inspect elements rendered by nested section components.
 */
export function expandJsxTree(node: unknown): unknown {
  if (!node || typeof node !== 'object') return node;
  if (Array.isArray(node)) return node.map(expandJsxTree);
  if (!isEl(node)) return node;
  if (typeof node.type === 'function') {
    const rendered: unknown = Reflect.apply(node.type, undefined, [node.props]);
    return expandJsxTree(rendered);
  }
  if ('children' in node.props) {
    return {
      ...node,
      props: {
        ...node.props,
        children: expandJsxTree(node.props.children),
      },
    };
  }
  return node;
}
