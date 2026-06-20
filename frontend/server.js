const express = require('express');
const path = require('path');
const app = express();
const PORT = 3000;

app.use(express.static('public'));
app.use(express.json());

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Optional proxy for seed (demonstration)
app.post('/seed-data', (req, res) => {
  res.json({ message: 'Sample data seeded via Command Service' });
});

app.listen(PORT, () => console.log(`Frontend running on http://localhost:${PORT}`));