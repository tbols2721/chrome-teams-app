// src/shared/dom.ts
function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  if (props.class) node.className = props.class;
  if (props.text !== void 0) node.textContent = props.text;
  if (props.title) node.title = props.title;
  if (props.id) node.id = props.id;
  if (props.hidden) node.hidden = true;
  if (props.for) node.setAttribute("for", props.for);
  const input = node;
  if (props.type) input.type = props.type;
  if (props.value !== void 0) input.value = props.value;
  if (props.placeholder) input.placeholder = props.placeholder;
  if (props.checked !== void 0) input.checked = props.checked;
  if (props.disabled !== void 0) input.disabled = props.disabled;
  for (const [name, value] of Object.entries(props.attrs ?? {})) node.setAttribute(name, value);
  for (const [name, handler] of Object.entries(props.on ?? {})) {
    node.addEventListener(name, handler);
  }
  for (const child of children) {
    if (child) node.append(child);
  }
  return node;
}
function clear(node) {
  while (node.firstChild) node.firstChild.remove();
}

export {
  el,
  clear
};
