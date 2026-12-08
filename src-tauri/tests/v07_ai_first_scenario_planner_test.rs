use ai_mobile_test_studio_lib::android::action_engine::{ActionEngine, ActionType};
use ai_mobile_test_studio_lib::android::inspector::{ElementRole, ScreenModel, UIElement};

#[test]
fn test_complex_natural_language_not_treated_as_naive_command() {
    let complex_step = "Faturasız Paket Al ekranındaki GSM numarası giriş alanını bul. TARGET DATA kolonunda verilen prepaid GSM numarasını bu alana gir ve İlerle butonuna tıkla.";
    let parsed = ActionEngine::parse_turkish_command(complex_step);

    if let Ok(action) = parsed {
        if let Some(target) = action.target {
            assert_ne!(target, complex_step);
        }
    }
}

#[test]
fn test_swipe_directions_parsing() {
    let swipe_left = ActionEngine::parse_turkish_command("sola kaydır").unwrap();
    assert_eq!(swipe_left.action_type, ActionType::SwipeLeft);

    let swipe_right = ActionEngine::parse_turkish_command("sağa kaydır").unwrap();
    assert_eq!(swipe_right.action_type, ActionType::SwipeRight);

    let swipe_up = ActionEngine::parse_turkish_command("yukarı kaydır").unwrap();
    assert_eq!(swipe_up.action_type, ActionType::SwipeUp);

    let swipe_down = ActionEngine::parse_turkish_command("aşağı kaydır").unwrap();
    assert_eq!(swipe_down.action_type, ActionType::SwipeDown);
}

#[test]
fn test_home_command_precision() {
    let home = ActionEngine::parse_turkish_command("ana ekrana dön").unwrap();
    assert_eq!(home.action_type, ActionType::Home);

    let open = ActionEngine::parse_turkish_command("Play Store'u aç").unwrap();
    assert_eq!(open.action_type, ActionType::Open);
    assert_eq!(open.target, Some("Play Store".to_string()));
}

#[test]
fn test_target_clean_and_resolve() {
    let dummy_screen = ScreenModel {
        device_id: "test_dev".to_string(),
        package_name: "com.example.app".to_string(),
        screen_width: 1080,
        screen_height: 2400,
        timestamp: 1000,
        element_count: 2,
        clickable_element_count: 2,
        scrollable_element_count: 0,
        elements: vec![
            UIElement {
                id: "el_1".to_string(),
                text: "Paket / TL Yükle / Fatura Öde".to_string(),
                content_description: "".to_string(),
                resource_id: "com.example.app:id/btn_package".to_string(),
                class_name: "android.widget.TextView".to_string(),
                package_name: "com.example.app".to_string(),
                clickable: true,
                enabled: true,
                focusable: false,
                focused: false,
                scrollable: false,
                selected: false,
                checked: false,
                bounds: [100, 200, 500, 300],
                center_x: 300,
                center_y: 250,
                visible: true,
                role: ElementRole::Text,
            },
            UIElement {
                id: "el_2".to_string(),
                text: "Faturasız Paket Al".to_string(),
                content_description: "".to_string(),
                resource_id: "com.example.app:id/btn_prepaid".to_string(),
                class_name: "android.widget.Button".to_string(),
                package_name: "com.example.app".to_string(),
                clickable: true,
                enabled: true,
                focusable: false,
                focused: false,
                scrollable: false,
                selected: false,
                checked: false,
                bounds: [100, 400, 500, 500],
                center_x: 300,
                center_y: 450,
                visible: true,
                role: ElementRole::Button,
            },
        ],
        raw_xml: "".to_string(),
        xml_hash: "".to_string(),
        xml_size_bytes: 0,
    };

    let resolved = ActionEngine::resolve_target(&dummy_screen, "Paket / TL Yükle kartına tıkla").unwrap();
    assert_eq!(resolved.element.text, "Paket / TL Yükle / Fatura Öde");

    let resolved2 = ActionEngine::resolve_target(&dummy_screen, "Faturasız Paket Al seçeneğine bas").unwrap();
    assert_eq!(resolved2.element.text, "Faturasız Paket Al");
}
