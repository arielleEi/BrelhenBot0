(function registerCsvCell(root, factory) {
  const csvCell = factory();
  if (typeof module === 'object' && module.exports) module.exports = csvCell;
  else root.csvCell = csvCell;
})(globalThis, function createCsvCell() {
  return function csvCell(value) {
    let text = String(value ?? '');
    if (/^[\t\r\n ]*[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
});
