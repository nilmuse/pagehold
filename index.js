export function lockPageScroll() {
  const style = document.documentElement.style;
  const previous = ['overflow-x', 'overflow-y'].map((name) => [
    name, style.getPropertyValue(name), style.getPropertyPriority(name),
  ]);

  style.setProperty('overflow', 'hidden', 'important');

  return () => {
    for (const [name, value, priority] of previous) {
      style.setProperty(name, value, priority);
    }
  };
}
