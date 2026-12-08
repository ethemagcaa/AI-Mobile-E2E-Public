import { ContainerExplorer } from '../containerExplorer';

function runV096IntentTests() {
  console.log('=== RUNNING V0.9.6 INTENT EXTRACTION TESTS ===');

  // TEST 1: Exact Production Case 2
  const case2Text = 'Ana ekranda Misafir İşlemler bölümünü bul. Bu bölümdeki seçenekler arasından Ekspres Sipariş seçeneğini bul ve tıkla. Seçenek ekranda görünmüyorsa Misafir İşlemler seçenekleri üzerinde sağa veya sola kaydırarak ara.';
  const intent2 = ContainerExplorer.extractSectionAndTarget(case2Text);
  console.log('Case 2 Intent Result:', JSON.stringify(intent2, null, 2));

  if (intent2.sectionContext !== 'Misafir İşlemler') {
    throw new Error(`Expected sectionContext == 'Misafir İşlemler', got '${intent2.sectionContext}'`);
  }
  if (intent2.target !== 'Ekspres Sipariş') {
    throw new Error(`Expected target == 'Ekspres Sipariş', got '${intent2.target}'`);
  }
  if (intent2.action !== 'FIND_AND_TAP') {
    throw new Error(`Expected action == 'FIND_AND_TAP', got '${intent2.action}'`);
  }
  if (intent2.searchStrategy !== 'HORIZONTAL_IF_NEEDED' || !intent2.explorationAllowed) {
    throw new Error(`Expected searchStrategy == 'HORIZONTAL_IF_NEEDED' and explorationAllowed == true`);
  }

  // TEST 2: Exact Production Case 3
  const case3Text = 'Ekspres Sipariş ekranında Başla butonuna tıklanır.';
  const intent3 = ContainerExplorer.extractSectionAndTarget(case3Text);
  console.log('Case 3 Intent Result:', JSON.stringify(intent3, null, 2));

  if (intent3.screenContext !== 'Ekspres Sipariş') {
    throw new Error(`Expected screenContext == 'Ekspres Sipariş', got '${intent3.screenContext}'`);
  }
  if (intent3.target !== 'Başla') {
    throw new Error(`Expected target == 'Başla', got '${intent3.target}'`);
  }
  if (intent3.action !== 'TAP') {
    throw new Error(`Expected action == 'TAP', got '${intent3.action}'`);
  }
  if (intent3.explorationAllowed !== false) {
    throw new Error(`Expected explorationAllowed == false`);
  }
  if (intent3.sectionContext !== undefined) {
    throw new Error(`Expected sectionContext == undefined for Case 3`);
  }

  // TEST 3: Exact Production Case 4 (Prepaid GSM)
  const case4Text = 'Faturasız Paket Al ekranındaki GSM numarası giriş alanını bul. TARGET DATA kolonunda verilen prepaid GSM numarasını bu alana gir ve İlerle butonuna tıkla.';
  const intent4 = ContainerExplorer.extractSectionAndTarget(case4Text);
  console.log('Case 4 Intent Result:', JSON.stringify(intent4, null, 2));

  if (intent4.screenContext !== 'Faturasız Paket Al') {
    throw new Error(`Expected screenContext == 'Faturasız Paket Al', got '${intent4.screenContext}'`);
  }
  if (intent4.target !== 'GSM numarası') {
    throw new Error(`Expected target == 'GSM numarası', got '${intent4.target}'`);
  }
  if (intent4.action !== 'TYPE') {
    throw new Error(`Expected action == 'TYPE', got '${intent4.action}'`);
  }
  if (intent4.sectionContext !== undefined) {
    throw new Error(`Expected sectionContext == undefined for Case 4`);
  }

  // TEST 4: Sanity Rejection of Corrupted Parser Fragments
  const invalidCases = ['ü bul', 'b', 'ü', 'nü bul', 'butonuna', 'seçeneğini', 'Misafir İşlemler b'];
  for (const inv of invalidCases) {
    const isValid = ContainerExplorer.isValidSemanticToken(inv);
    console.log(`Checking fragment '${inv}' -> isValid: ${isValid}`);
    if (isValid) {
      throw new Error(`Expected fragment '${inv}' to be rejected by isValidSemanticToken`);
    }
  }

  console.log('=== ALL V0.9.6 INTENT EXTRACTION TESTS PASSED! ===');
}

export { runV096IntentTests };
