import * as XLSX from '../src/services/excel/safeXlsxCodec.mjs';
import * as fs from 'fs';
import * as path from 'path';

const outDir = path.join(process.cwd(), 'sample_workbooks');
if (!fs.existsSync(outDir)) {
  fs.mkdirSync(outDir, { recursive: true });
}

// =========================================================================
// WORKBOOK 1: DemoRegression.xlsx (100% Synthetic DemoShop / Android Cases)
// =========================================================================
const wb1 = XLSX.utils.book_new();

const dataSheet1 = [
  ['Kullanici_Tipi', 'Telefon_No', 'Sifre', 'Aciklama'],
  ['GUEST_USER', '05550000001', 'DemoPass123!', 'Synthetic guest test profile'],
  ['STANDARD_USER', '05550000002', 'DemoPass456!', 'Synthetic standard user profile'],
  ['PREMIUM_USER', '05550000003', 'DemoPass789!', 'Synthetic premium member profile'],
];
const wsData1 = XLSX.utils.aoa_to_sheet(dataSheet1);
XLSX.utils.book_append_sheet(wb1, wsData1, 'Kullanici_Verileri');

const caseSheet1 = [
  ['Senaryo_ID', 'Senaryo_Adi', 'Adim_No', 'Islem_Metni', 'Beklenen_Sonuc'],
  ['TC_01', 'Play Store Arama ve Navigasyon', 1, 'Play Store uygulamasını aç', 'Uygulama ana ekranı görüntülenir'],
  ['', '', 2, 'Arama çubuğuna tıkla', 'Klavye açılır'],
  ['', '', 3, 'Hesap seçeneğine dokun', 'Hesap menüsü listelenir'],
  ['TC_02', 'Ayarlar Menüsü Kontrolü', 1, 'Ayarlar menüsünü aç', 'Ayarlar listelenir'],
  ['', '', 2, 'Ekran ayarlarına dokun', 'Ekran seçenekleri görüntülenir'],
];
const wsCase1 = XLSX.utils.aoa_to_sheet(caseSheet1);
XLSX.utils.book_append_sheet(wb1, wsCase1, 'Giris_Senaryolari');

fs.writeFileSync(path.join(outDir, 'DemoRegression.xlsx'), XLSX.write(wb1));
console.log('Generated: sample_workbooks/DemoRegression.xlsx');

// =========================================================================
// WORKBOOK 2: CustomFormat.xlsx (100% Synthetic DemoShop Checkout Cases)
// =========================================================================
const wb2 = XLSX.utils.book_new();

const dataSheet2 = [
  ['ProfileKey', 'MSISDN', 'SecurityCode', 'Note'],
  ['PREPAID_USER', '05550000004', '1111', 'Synthetic basic account'],
  ['POSTPAID_USER', '05550000005', '2222', 'Synthetic billing account'],
];
const wsData2 = XLSX.utils.aoa_to_sheet(dataSheet2);
XLSX.utils.book_append_sheet(wb2, wsData2, 'Account_List');

const caseSheet2 = [
  ['Suite', 'CaseID', 'Title', 'StepNumber', 'ActionDescription', 'ExpectedOutcome', 'Precondition', 'Priority'],
  ['DemoShop Checkout', 'PAY-101', 'Add Item to Cart and Review', 1, 'Open Catalog tab', 'Product catalog is visible', 'User is signed in', 'High'],
  ['', '', '', 2, 'Select Express Item', 'Product details open', '', 'High'],
  ['', '', '', 3, 'Tap Add to Cart', 'Cart badge increments', '', 'High'],
  ['DemoShop Checkout', 'PAY-102', 'Order History Check', 1, 'Open My Orders menu', 'Recent orders list is displayed', 'Account has sample order', 'Medium'],
  ['', '', '', 2, 'Tap Order Details', 'Order status summary appears', '', 'Medium'],
];
const wsCase2 = XLSX.utils.aoa_to_sheet(caseSheet2);
XLSX.utils.book_append_sheet(wb2, wsCase2, 'Checkout_Cases');

const changelogSheet2 = [
  ['Surum', 'Tarih', 'Yapan', 'Not'],
  ['v1.0', '2026-10-01', 'QA Team', 'Initial synthetic DemoShop regression suite'],
];
const wsLog2 = XLSX.utils.aoa_to_sheet(changelogSheet2);
XLSX.utils.book_append_sheet(wb2, wsLog2, 'Surum_Gecmisi');

fs.writeFileSync(path.join(outDir, 'CustomFormat.xlsx'), XLSX.write(wb2));
console.log('Generated: sample_workbooks/CustomFormat.xlsx');

// =========================================================================
// WORKBOOK 3: Sample_DeepLink_Suite.xlsx (100% Synthetic DemoShop Links)
// =========================================================================
const wb3 = XLSX.utils.book_new();

const dlSheet = [
  ['No', 'Giriş Yapılacak Data', 'Deeplink/Link', 'Deeplink', 'Notlar', 'Target Data', 'Target Data Password', 'iOS', 'Android (Samsung)', 'Android (Diğer)'],
  ['DL_1', 'Guest (No Login)', 'https://demo.app.link/home', 'demoshop://home', 'DemoShop Home Screen', '—', '', '', '', ''],
  ['DL_2', 'Standard User', 'https://demo.app.link/catalog', 'demoshop://catalog', 'Catalog & Featured Products', '05550000002', 'DemoPass456!', '', '', ''],
  ['DL_3', 'Standard User', 'https://demo.app.link/orders', 'demoshop://orders', 'My Orders History Screen', '05550000002', 'DemoPass456!', '', '', ''],
  ['DL_4', 'Premium User', 'https://demo.app.link/profile', 'demoshop://profile', 'Account Profile & Preferences', '05550000003', 'DemoPass789!', '', '', ''],
  ['DL_5', 'Guest (No Login)', 'https://demo.app.link/help', 'demoshop://help', 'Help Center & FAQ', '—', '', '', '', ''],
];
const wsDl = XLSX.utils.aoa_to_sheet(dlSheet);
XLSX.utils.book_append_sheet(wb3, wsDl, 'DeepLink_Scenarios');

fs.writeFileSync(path.join(outDir, 'Sample_DeepLink_Suite.xlsx'), XLSX.write(wb3));
console.log('Generated: sample_workbooks/Sample_DeepLink_Suite.xlsx');
