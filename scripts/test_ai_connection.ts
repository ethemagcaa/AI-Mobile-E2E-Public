import { getGeminiApiKey, getGeminiModel, testGeminiConnection } from '../src/config/aiConfig.ts';

async function main() {
  console.log('Testing Gemini configuration...');
  const key = getGeminiApiKey();
  const model = getGeminiModel();
  console.log('API Key configured:', !!key, 'Length:', key?.length || 0);
  console.log('Active Model:', model);

  const res = await testGeminiConnection(true);
  console.log('Result:', JSON.stringify(res, null, 2));
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
