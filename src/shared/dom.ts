// A small element builder. The UI code uses no innerHTML, so page text cannot become markup.

type Child = Node | string | null | undefined | false;

export interface Props {
  class?: string;
  text?: string;
  title?: string;
  type?: string;
  value?: string;
  placeholder?: string;
  checked?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  for?: string;
  id?: string;
  attrs?: Record<string, string>;
  on?: Partial<{ [K in keyof HTMLElementEventMap]: (event: HTMLElementEventMap[K]) => void }>;
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props = {},
  children: Child[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== undefined) node.textContent = props.text;
  if (props.title) node.title = props.title;
  if (props.id) node.id = props.id;
  if (props.hidden) node.hidden = true;
  if (props.for) node.setAttribute('for', props.for);
  const input = node as unknown as HTMLInputElement;
  if (props.type) input.type = props.type;
  if (props.value !== undefined) input.value = props.value;
  if (props.placeholder) input.placeholder = props.placeholder;
  if (props.checked !== undefined) input.checked = props.checked;
  if (props.disabled !== undefined) input.disabled = props.disabled;
  for (const [name, value] of Object.entries(props.attrs ?? {})) node.setAttribute(name, value);
  for (const [name, handler] of Object.entries(props.on ?? {})) {
    node.addEventListener(name, handler as EventListener);
  }
  for (const child of children) {
    if (child) node.append(child);
  }
  return node;
}

export function clear(node: Element): void {
  while (node.firstChild) node.firstChild.remove();
}
