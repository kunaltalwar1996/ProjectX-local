const fs = require('node:fs');
const path = require('node:path');

const exampleEnvPath = path.resolve(__dirname, '..', '.env.example');
const exampleEnvLines = fs.readFileSync(exampleEnvPath, 'utf8').split(/\r?\n/);

function readExampleValue(key) {
  const prefix = `${key}=`;
  let value = '';

  for (const line of exampleEnvLines) {
    if (line.startsWith(prefix)) value = line.slice(prefix.length).trim();
  }

  return value;
}

module.exports = {
  supabaseUrl: readExampleValue('VITE_SUPABASE_URL'),
  supabaseAnonKey: readExampleValue('VITE_SUPABASE_ANON_KEY')
};
