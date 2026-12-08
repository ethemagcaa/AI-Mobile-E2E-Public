// Auto-generated 2-case Settings E2E Test directly matching Excel-style steps
import { test } from '@e2e-dev/mobile';

test('CASE-01 - Ayarlar uygulamasını aç ve Ekran veya Bağlantılar seçeneğini bul', async ({ app, agent }) => {
  // Case starts from initial app launch
  await app.open();

  // Step 1: Ekranın başarıyla açıldığını ve ayar listesinin görüntülendiğini doğrula
  await agent.assert('Ayarlar ana ekranı açılmış ve liste seçenekleri görüntüleniyor olmalı');
});

test('CASE-02 - Bildirimler veya Sesler ayarlarını doğrula', async ({ agent }) => {
  // Step 2: Bildirimler veya Ses veya Ekran seçeneğinin ekranda olduğunu doğrula
  await agent.assert('Ekranda Bildirimler, Sesler veya Ekran gibi ayarlardan en az biri görüntülenmeli');
});
