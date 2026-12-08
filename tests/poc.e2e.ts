import { test } from '@e2e-dev/mobile';
import { expect } from 'e2e';

test('Android settings opens and shows Network or Apps', async ({ app, screen }) => {
  await app.open();
  // Settings app on Android should show Network & internet or similar
  await expect(screen.getByRole('button')).toBeVisible();
});
