use ai_mobile_test_studio_lib::android::action_engine::ActionEngine;
use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;

#[test]
fn test_v096_exact_production_case2_intent_and_section_integrity() {
    let sentence = "Ana ekranda Misafir İşlemler bölümünü bul. Bu bölümdeki seçenekler arasından Ekspres Sipariş seçeneğini bul ve tıkla. Seçenek ekranda görünmüyorsa Misafir İşlemler seçenekleri üzerinde sağa veya sola kaydırarak ara.";

    // 1. Target Query Cleaning must NOT produce corrupted fragments like "ü bul" or single letters
    let cleaned_target = ActionEngine::clean_target_query(sentence);
    println!("Cleaned Target: '{}'", cleaned_target);

    // Ensure corrupted fragments are prevented
    assert_ne!(cleaned_target, "ü bul");
    assert_ne!(cleaned_target, "b");
    assert_ne!(cleaned_target, "Misafir İşlemler b");
    assert!(!cleaned_target.ends_with(" b"));

    // 2. Normalization of section and target
    let norm_section = ActionEngine::normalize_turkish("Misafir İşlemler");
    assert_eq!(norm_section, "misafir islemler");

    let norm_target = ActionEngine::normalize_turkish("Ekspres Sipariş");
    assert_eq!(norm_target, "ekspres siparis");

    // 3. Screen Hierarchy Lookup with exact section "Misafir İşlemler"
    let inspector = ScreenInspector::new();
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <!-- Top Hero Banner Carousel -->
    <node index="0" text="" resource-id="com.example.app:id/hero_carousel" class="androidx.viewpager2.widget.ViewPager2" package="com.example.app" content-desc="Fırsatlar ve Kampanyalar" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,100][1080,450]" />

    <!-- Section Heading -->
    <node index="1" text="MİSAFİR İŞLEMLER" resource-id="com.example.app:id/section_guest" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,500][600,580]" />

    <!-- Misafir İşlemler Carousel (SCROLLABLE #4) -->
    <node index="2" text="" resource-id="com.example.app:id/recycler_guest" class="androidx.recyclerview.widget.RecyclerView" package="com.example.app" content-desc="MİSAFİR İŞLEMLER" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,600][1080,1050]">
      <node index="0" text="Standart Kargo" resource-id="com.example.app:id/c1" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,620][450,1020]" />
      <node index="1" text="Standart Kargo Başvuru Takip" resource-id="com.example.app:id/c2" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,620][900,1020]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse xml hierarchy");
    let scrollables: Vec<_> = parsed.elements.iter().filter(|e| e.scrollable || e.class_name.contains("RecyclerView")).collect();

    // Exact lookup by section "Misafir İşlemler"
    let matched_container = scrollables.iter().find(|s| {
        ActionEngine::normalize_turkish(&s.content_description) == norm_section
    });

    assert!(matched_container.is_some(), "Misafir İşlemler container must match exact normalized description");
    let c = matched_container.unwrap();
    assert_eq!(c.bounds, [0, 600, 1080, 1050]);
}

#[test]
fn test_v096_case3_and_case4_intent_cleaning() {
    let case3 = "Ekspres Sipariş ekranında Başla butonuna tıklanır.";
    let cleaned3 = ActionEngine::clean_target_query(case3);
    println!("Cleaned Case 3: '{}'", cleaned3);
    assert!(cleaned3.contains("Başla") || cleaned3.contains("Ekspres Sipariş"));

    let case4 = "Faturasız Paket Al ekranındaki GSM numarası giriş alanını bul.";
    let cleaned4 = ActionEngine::clean_target_query(case4);
    println!("Cleaned Case 4: '{}'", cleaned4);
    assert!(cleaned4.contains("GSM") || cleaned4.contains("Faturasız"));
}
