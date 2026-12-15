const XLSX = require('xlsx')
const rows = [['Order', 'Date', 'Region', 'Product', 'Units', 'Price', 'Total']]
const regions = ['North', 'South', 'East', 'West'], products = ['Laptop', 'Monitor', 'Keyboard', 'Mouse', 'Dock']
for (let i = 1; i <= 20000; i++) rows.push([1000 + i, new Date(Date.UTC(2026, i % 12, (i % 28) + 1)), regions[i % 4], products[(i * 7) % 5], (i * 13) % 50 + 1, [999, 249, 59, 25, 179][(i * 7) % 5], null])
const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true })
for (let r = 2; r <= rows.length; r++) ws['G' + r] = { t: 'n', f: `E${r}*F${r}`, v: rows[r - 1][4] * rows[r - 1][5] }
const wb = XLSX.utils.book_new()
XLSX.utils.book_append_sheet(wb, ws, 'Orders')
XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Region', 'Manager'], ['North', 'Asha'], ['South', 'Ravi'], ['East', 'Meera'], ['West', 'John']]), 'Regions')
XLSX.writeFile(wb, process.argv[2])
console.log('ok')
