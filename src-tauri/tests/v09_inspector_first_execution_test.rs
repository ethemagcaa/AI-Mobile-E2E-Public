use ai_mobile_test_studio_lib::android::action_engine::ActionEngine;
use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;

#[test]
fn test_v09_direct_exact_native_resolution() {
    let inspector = ScreenInspector::new();

    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/main_layout" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Giriş Yap" resource-id="com.example.app:id/btn_login" class="android.widget.Button" package="com.example.app" content-desc="Giriş Butonu" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" bounds="[100,500][980,620]" />
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Should parse hierarchy");
    let res = ActionEngine::resolve_target(&parsed, "Giriş Yap").expect("Should resolve Giriş Yap button");

    assert_eq!(res.element.text, "Giriş Yap");
    assert_eq!(res.element.resource_id, "com.example.app:id/btn_login");
    assert!(res.element.clickable);
    assert_eq!(res.element.bounds, [100, 500, 980, 620]);
    assert!(res.match_reason.contains("Exact text"));
    assert!(res.confidence_score >= 95);
}

#[test]
fn test_v09_actionable_ancestor_card_resolution() {
    let inspector = ScreenInspector::new();

    // In modern Android UI, CardView or FrameLayout is clickable, while inner TextView has clickable="false"
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="" resource-id="com.example.app:id/card_express_order" class="androidx.cardview.widget.CardView" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" bounds="[50,300][450,700]">
      <node index="0" text="Ekspres Sipariş" resource-id="com.example.app:id/tv_title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[80,350][420,450]" />
      <node index="1" text="Detayları İnceleyin" resource-id="com.example.app:id/tv_desc" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[80,470][420,550]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Should parse hierarchy");
    let res = ActionEngine::resolve_target(&parsed, "Ekspres Sipariş").expect("Should resolve target");

    // The text matches the inner text node
    assert_eq!(res.element.text, "Ekspres Sipariş");
    // Bounds must allow tapping inside the container
    assert_eq!(res.element.bounds, [80, 350, 420, 450]);
}

#[test]
fn test_v09_search_scroll_reinspect_resolution() {
    let inspector = ScreenInspector::new();

    // 1. Initial screen: Target "Faturasız Hat Başvurusu" is NOT present in current viewport
    let xml_initial = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Hattımı Taşı" resource-id="com.example.app:id/c1" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,320][450,720]" />
    <node index="1" text="Fatura Ödeme Noktası" resource-id="com.example.app:id/c2" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,320][900,720]" />
  </node>
</hierarchy>"#;

    let parsed_initial = inspector.parse_xml_hierarchy("test_device", xml_initial).expect("Parse initial");
    let initial_res = ActionEngine::resolve_target(&parsed_initial, "Faturasız Hat Başvurusu");
    assert!(initial_res.is_err(), "Target should NOT be found on initial screen before scrolling");

    // 2. Post-scroll fresh inspection: Target is now visible in the viewport!
    let xml_post_scroll = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Faturasız Hat Başvurusu" resource-id="com.example.app:id/c3" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,320][450,720]" />
    <node index="1" text="Ekspres Sipariş" resource-id="com.example.app:id/c4" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,320][900,720]" />
  </node>
</hierarchy>"#;

    let parsed_post = inspector.parse_xml_hierarchy("test_device", xml_post_scroll).expect("Parse post scroll");
    let post_res = ActionEngine::resolve_target(&parsed_post, "Faturasız Hat Başvurusu").expect("Target must be resolved after scroll");

    assert_eq!(post_res.element.text, "Faturasız Hat Başvurusu");
    assert!(post_res.element.clickable);
    assert!(post_res.match_reason.contains("Exact text"));
}

#[test]
fn test_v09_post_action_screen_verification() {
    let inspector = ScreenInspector::new();

    // After clicking "Ekspres Sipariş", the expected screen "Telefon Numaranızı Paylaşın" is opened
    let xml_destination = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Telefon Numaranızı Paylaşın" resource-id="com.example.app:id/header_title" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,150][900,250]" />
    <node index="1" text="Başla" resource-id="com.example.app:id/btn_start" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="true" focused="false" scrollable="false" selected="false" bounds="[100,1200][980,1320]" />
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml_destination).expect("Parse destination");
    
    // Deterministic keyword verification on fresh hierarchy
    let contains_expected = parsed.elements.iter().any(|e| {
        e.text.contains("Telefon Numaranızı Paylaşın") || e.text.contains("Başla")
    });

    assert!(contains_expected, "Fresh hierarchy must contain expected verification keywords");
}
