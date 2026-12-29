export type El = { type: unknown; props: Record<string, unknown>; key?: unknown };

export function findFirst(node: unknown, predicate: (el: El) => boolean): El | null {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = findFirst(child, predicate);
      if (found) return found;
    }
    return null;
  }
  const el = node as El;
  if (predicate(el)) return el;
  return findFirst(el.props?.children, predicate);
}

export function findAll(node: unknown, predicate: (el: El) => boolean, acc: El[] = []): El[] {
  if (!node || typeof node !== 'object') return acc;
  if (Array.isArray(node)) {
    for (const child of node) findAll(child, predicate, acc);
    return acc;
  }
  const el = node as El;
  if (predicate(el)) acc.push(el);
  findAll(el.props?.children, predicate, acc);
  return acc;
}

export function collectText(node: unknown): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(collectText).join(' ');
  if (typeof node === 'object') {
    return collectText((node as El).props?.children);
  }
  return '';
}

export function flattenStyle(style: unknown): Record<string, unknown> {
  if (!style) return {};
  if (Array.isArray(style)) {
    return Object.assign({}, ...style.map(flattenStyle));
  }
  if (typeof style === 'object') {
    return style as Record<string, unknown>;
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
  const el = node as El;
  if (typeof el.type === 'function') {
    const rendered = (el.type as (props: Record<string, unknown>) => unknown)(el.props ?? {});
    return expandJsxTree(rendered);
  }
  if (el.props && 'children' in el.props) {
    return {
      ...el,
      props: {
        ...el.props,
        children: expandJsxTree(el.props.children),
      },
    };
  }
  return el;
}
