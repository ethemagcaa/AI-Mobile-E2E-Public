import { SemanticRole, TargetKind } from '../dsl/types';

/**
 * Generic multi-language dictionary for semantic roles (Turkish & English).
 * NEVER contains company/app-specific strings. Only general UI vocabulary.
 */
export const SEMANTIC_ROLE_KEYWORDS: Record<SemanticRole, string[]> = {
  CLOSE: [
    'kapat', 'close', 'carpi', 'cancel', 'iptal', 'vazgec', 'dismiss', 'exit', 'cikis', 'x', 'cross', 'shut',
    'btn_close', 'icon_close', 'ic_close', 'close_button', 'dismiss_button'
  ],
  BACK: [
    'geri', 'back', 'previous', 'onceki', 'don', 'navigate up', 'nav up', '<', '←', 'chevron left', 'arrow left',
    'btn_back', 'icon_back', 'ic_back', 'arrow_back', 'navigation_back'
  ],
  SEARCH: [
    'ara', 'search', 'arama', 'bul', 'find', 'query', 'buyutec', 'magnifier', 'lens',
    'btn_search', 'icon_search', 'ic_search', 'search_button', 'search_src_text'
  ],
  SUBMIT: [
    'gonder', 'submit', 'basla', 'start', 'devam', 'continue', 'kaydet', 'save', 'tamamla', 'apply', 'basvur', 'onayla', 'ilerle',
    'btn_submit', 'btn_start', 'btn_continue', 'btn_save', 'btn_apply'
  ],
  CANCEL: [
    'iptal', 'cancel', 'vazgec', 'dismiss', 'reddet', 'reject', 'hayir', 'no',
    'btn_cancel', 'cancel_button', 'negative_button'
  ],
  CONFIRM: [
    'onayla', 'confirm', 'tamam', 'ok', 'yes', 'evet', 'kabul', 'cikis', 'accept', 'anladim',
    'btn_confirm', 'confirm_button', 'positive_button'
  ],
  MENU: [
    'menu', 'drawer', 'hamburger', 'side menu', 'navigation drawer', 'secenekler',
    'btn_menu', 'icon_menu', 'ic_menu', 'drawer_toggle'
  ],
  ADD: [
    'ekle', 'add', 'yeni', 'new', 'create', 'olustur', '+', 'plus',
    'btn_add', 'icon_add', 'ic_add', 'fab_add', 'plus_button'
  ],
  DELETE: [
    'sil', 'delete', 'remove', 'kaldir', 'cop', 'cop kutusu', 'trash', 'bin', 'temizle', 'clear',
    'btn_delete', 'icon_delete', 'ic_delete', 'trash_button'
  ],
  EDIT: [
    'duzenle', 'edit', 'degistir', 'modify', 'kalem', 'pen', 'pencil',
    'btn_edit', 'icon_edit', 'ic_edit'
  ],
  SETTINGS: [
    'ayarlar', 'settings', 'ayar', 'preferences', 'cark', 'gear', 'config',
    'btn_settings', 'icon_settings', 'ic_settings'
  ],
  NEXT: [
    'ileri', 'next', 'sonraki', 'forward', '>', '→', 'chevron right', 'arrow right',
    'btn_next', 'icon_next', 'arrow_forward'
  ],
  SHARE: [
    'paylas', 'share', 'gonder', 'send',
    'btn_share', 'icon_share', 'ic_share'
  ],
  MORE: [
    'daha fazla', 'more', 'diger', 'other', 'uc nokta', 'dots', 'overflow',
    'btn_more', 'icon_more', 'action_overflow'
  ],
  NONE: [],
};

/**
 * Expected Android widget classes mapped to TargetKind.
 */
export const TARGET_KIND_CLASS_HINTS: Record<TargetKind, string[]> = {
  BUTTON: ['android.widget.button', 'android.widget.imagebutton', 'appcompatbutton', 'materialbutton', 'button'],
  ICON: ['android.widget.imageview', 'android.widget.imagebutton', 'appcompattimageview', 'image', 'icon', 'floatingactionbutton'],
  INPUT: ['android.widget.edittext', 'edittext', 'textinputedittext', 'autocompletetextview'],
  CARD: ['cardview', 'materialcardview', 'framelayout', 'relativelayout', 'viewgroup', 'linearlayout'],
  LIST_ITEM: ['linearlayout', 'relativelayout', 'constraintlayout', 'viewgroup'],
  TAB: ['tabitem', 'tabview', 'tab', 'bottomnavigationitemview'],
  DIALOG_ACTION: ['android.widget.button', 'button', 'textview'],
  TOGGLE: ['switch', 'switchcompat', 'togglebutton', 'checkbox', 'radiobutton'],
  NAVIGATION: ['imageview', 'imagebutton', 'navigationview', 'toolbar'],
  TEXT: ['android.widget.textview', 'textview', 'appcompattextview'],
};

export function normalizeTurkishText(text: string): string {
  if (!text) return '';
  return text
    .replace(/İ/g, 'i')
    .replace(/I/g, 'i')
    .replace(/ı/g, 'i')
    .replace(/Ş/g, 's')
    .replace(/ş/g, 's')
    .replace(/Ğ/g, 'g')
    .replace(/ğ/g, 'g')
    .replace(/Ü/g, 'u')
    .replace(/ü/g, 'u')
    .replace(/Ö/g, 'o')
    .replace(/ö/g, 'o')
    .replace(/Ç/g, 'c')
    .replace(/ç/g, 'c')
    .toLowerCase()
    .replace(/\u0307/g, '') // remove combining dot above (U+0307)
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeToken(text: string): string {
  if (!text) return '';
  return normalizeTurkishText(text).replace(/\s+/g, '');
}

