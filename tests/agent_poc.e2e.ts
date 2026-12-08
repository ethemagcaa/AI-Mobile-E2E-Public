import { test } from '@e2e-dev/mobile';

test('Agent interacts with Android Settings in natural language', async ({ app, agent }) => {
  await app.open();
  await agent.act('find and tap Network & internet or Connections');
  await agent.assert('we are on the network or connections settings screen');
});
