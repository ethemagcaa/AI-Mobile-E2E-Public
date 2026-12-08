use ai_mobile_test_studio_lib::android::action_engine::ActionEngine;
use ai_mobile_test_studio_lib::android::inspector::ScreenInspector;

#[test]
fn test_exact_section_semantic_lookup_resolves_correct_container() {
    let inspector = ScreenInspector::new();

    // Screen hierarchy with both a Top Hero Carousel AND a "Misafir İşlemler" carousel
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.example.app:id/root" class="android.widget.FrameLayout" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <!-- Top Hero Banner Carousel -->
    <node index="0" text="" resource-id="com.example.app:id/hero_carousel" class="androidx.viewpager2.widget.ViewPager2" package="com.example.app" content-desc="Fırsatlar ve Kampanyalar" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,100][1080,450]">
      <node index="0" text="Yıldızlı Günler Kampanyası" resource-id="com.example.app:id/banner1" class="android.widget.ImageView" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,100][1080,450]" />
    </node>

    <!-- Section Heading -->
    <node index="1" text="MİSAFİR İŞLEMLER" resource-id="com.example.app:id/section_guest" class="android.widget.TextView" package="com.example.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,500][600,580]" />

    <!-- Misafir İşlemler Carousel -->
    <node index="2" text="" resource-id="com.example.app:id/recycler_guest" class="androidx.recyclerview.widget.RecyclerView" package="com.example.app" content-desc="MİSAFİR İŞLEMLER" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,600][1080,1050]">
      <node index="0" text="Standart Kargo" resource-id="com.example.app:id/c1" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,620][450,1020]" />
      <node index="1" text="Standart Kargo Başvuru Takip" resource-id="com.example.app:id/c2" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[500,620][900,1020]" />
      <node index="2" text="Ekspres Sipariş" resource-id="com.example.app:id/c3" class="android.widget.Button" package="com.example.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[950,620][1350,1020]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse xml hierarchy");

    let scrollables: Vec<_> = parsed.elements.iter().filter(|e| e.scrollable || e.class_name.contains("RecyclerView") || e.class_name.contains("ViewPager")).collect();
    assert_eq!(scrollables.len(), 2, "There must be exactly 2 scrollable containers detected");

    // Container #1: Hero Banner
    let hero = scrollables[0];
    assert_eq!(hero.bounds, [0, 100, 1080, 450]);

    // Container #2: Misafir İşlemler
    let guest_container = scrollables[1];
    assert_eq!(guest_container.bounds, [0, 600, 1080, 1050]);
    assert_eq!(
        ActionEngine::normalize_turkish(&guest_container.content_description),
        ActionEngine::normalize_turkish("Misafir İşlemler")
    );
}

#[test]
fn test_generic_section_routing_for_future_sections() {
    let inspector = ScreenInspector::new();

    // Screen with "Popüler İşlemler" and "Ek Paketler"
    let xml = r#"<?xml version='1.0' encoding='UTF-8' standalone='yes' ?>
<hierarchy rotation="0">
  <node index="0" text="" resource-id="com.app:id/root" class="android.widget.FrameLayout" package="com.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[0,0][1080,2400]">
    <node index="0" text="Popüler İşlemler" resource-id="com.app:id/h1" class="android.widget.TextView" package="com.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,100][500,180]" />
    <node index="1" text="" resource-id="com.app:id/rec1" class="androidx.recyclerview.widget.RecyclerView" package="com.app" content-desc="Popüler İşlemler" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,200][1080,550]">
      <node index="0" text="Fatura Öde" resource-id="com.app:id/i1" class="android.widget.Button" package="com.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,220][450,520]" />
    </node>

    <node index="2" text="Ek Paketler" resource-id="com.app:id/h2" class="android.widget.TextView" package="com.app" content-desc="" clickable="false" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,600][500,680]" />
    <node index="3" text="" resource-id="com.app:id/rec2" class="androidx.recyclerview.widget.RecyclerView" package="com.app" content-desc="Ek Paketler" clickable="false" enabled="true" focusable="false" focused="false" scrollable="true" selected="false" bounds="[0,700][1080,1050]">
      <node index="0" text="Haftalık 5GB" resource-id="com.app:id/i2" class="android.widget.Button" package="com.app" content-desc="" clickable="true" enabled="true" focusable="false" focused="false" scrollable="false" selected="false" bounds="[50,720][450,1020]" />
    </node>
  </node>
</hierarchy>"#;

    let parsed = inspector.parse_xml_hierarchy("test_device", xml).expect("Parse xml hierarchy");

    let scrollables: Vec<_> = parsed.elements.iter().filter(|e| e.scrollable || e.class_name.contains("RecyclerView")).collect();
    assert_eq!(scrollables.len(), 2);

    let pop_container = scrollables.iter().find(|s| ActionEngine::normalize_turkish(&s.content_description) == "populer islemler");
    assert!(pop_container.is_some(), "Popüler İşlemler container must match exact normalized description");
    assert_eq!(pop_container.unwrap().bounds, [0, 200, 1080, 550]);

    let ek_container = scrollables.iter().find(|s| ActionEngine::normalize_turkish(&s.content_description) == "ek paketler");
    assert!(ek_container.is_some(), "Ek Paketler container must match exact normalized description");
    assert_eq!(ek_container.unwrap().bounds, [0, 700, 1080, 1050]);
}
