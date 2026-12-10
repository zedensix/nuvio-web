// What the page and the in-window engine say to each other, checked at the
// boundary: the page is web content, so nothing reaches mpv unparsed. Only the
// macOS engine uses it; elsewhere it is built for its tests.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use serde::Serialize;
use serde_json::Value;

/// One of the file's audio or subtitle tracks, from mpv's `track-list`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct EngineTrack {
    pub id: i64,
    #[serde(rename = "type")]
    pub kind: String,
    pub lang: String,
    pub title: String,
    pub selected: bool,
    /// The URL a subtitle was added from, else null.
    pub external: Option<String>,
}

/// What the page sees four times a second, as `nuvio:engine` on `window`.
#[derive(Debug, Clone, Serialize)]
pub struct EngineState {
    pub position: f64,
    pub duration: f64,
    pub paused: bool,
    pub buffering: bool,
    pub ended: bool,
    pub volume: f64,
    pub muted: bool,
    pub tracks: Vec<EngineTrack>,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum SubtitleSize {
    Small,
    Medium,
    Large,
}

impl SubtitleSize {
    pub fn scale(self) -> f64 {
        match self {
            Self::Small => 0.8,
            Self::Medium => 1.0,
            Self::Large => 1.3,
        }
    }
}

/// What the page may ask of the engine. Anything else is refused.
#[derive(Debug, Clone, PartialEq)]
pub enum EngineCommand {
    Pause(bool),
    Seek(f64),
    Volume(f64),
    Mute(bool),
    Speed(f64),
    Audio(i64),
    Subtitle(Option<i64>),
    SubtitleAdd {
        url: String,
        lang: String,
    },
    SubtitleDelay(f64),
    SubtitleStyle {
        size: SubtitleSize,
        color: String,
        background: bool,
        outline: bool,
    },
}

/// mpv's `track-list` JSON, down to the audio and subtitle tracks.
pub fn parse_tracks(json: &str) -> Vec<EngineTrack> {
    let Ok(Value::Array(list)) = serde_json::from_str::<Value>(json) else {
        return Vec::new();
    };
    let text = |entry: &Value, name: &str| {
        entry
            .get(name)
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string()
    };
    list.iter()
        .filter_map(|entry| {
            let kind = entry.get("type").and_then(Value::as_str)?;
            if kind != "audio" && kind != "sub" {
                return None;
            }
            let id = entry.get("id").and_then(Value::as_i64)?;
            let external = (entry.get("external").and_then(Value::as_bool) == Some(true))
                .then(|| {
                    entry
                        .get("external-filename")
                        .and_then(Value::as_str)
                        .map(str::to_string)
                })
                .flatten();
            Some(EngineTrack {
                id,
                kind: kind.to_string(),
                lang: text(entry, "lang"),
                title: text(entry, "title"),
                selected: entry.get("selected").and_then(Value::as_bool) == Some(true),
                external,
            })
        })
        .collect()
}

fn track_id(value: Option<&Value>) -> Option<i64> {
    value.and_then(Value::as_i64).filter(|id| *id > 0)
}

fn finite(value: Option<&Value>) -> Option<f64> {
    value
        .and_then(Value::as_f64)
        .filter(|number| number.is_finite())
}

fn subtitle_add(command: &Value) -> Option<EngineCommand> {
    let url = command.get("url")?.as_str()?;
    let lang = command.get("lang")?.as_str()?;
    let lower = url.to_ascii_lowercase();
    let url_ok = url.len() <= 4096
        && (lower.starts_with("http://") || lower.starts_with("https://"))
        && !url.contains(['\n', '\0']);
    let lang_ok = lang.len() <= 35
        && lang
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || character == '-');
    (url_ok && lang_ok).then(|| EngineCommand::SubtitleAdd {
        url: url.to_string(),
        lang: lang.to_string(),
    })
}

fn subtitle_style(command: &Value) -> Option<EngineCommand> {
    let size = match command.get("size")?.as_str()? {
        "small" => SubtitleSize::Small,
        "medium" => SubtitleSize::Medium,
        "large" => SubtitleSize::Large,
        _ => return None,
    };
    let color = command.get("color")?.as_str()?;
    let hex = color.len() == 7
        && color.starts_with('#')
        && color[1..]
            .chars()
            .all(|character| character.is_ascii_hexdigit());
    if !hex {
        return None;
    }
    Some(EngineCommand::SubtitleStyle {
        size,
        color: color.to_string(),
        background: command.get("background")?.as_bool()?,
        outline: command.get("outline")?.as_bool()?,
    })
}

/// A command from the page, if every field is there with the right type.
pub fn parse_engine_command(command: &Value) -> Option<EngineCommand> {
    let flag = || command.get("value").and_then(Value::as_bool);
    let number = || finite(command.get("value"));
    match command.get("op")?.as_str()? {
        "pause" => flag().map(EngineCommand::Pause),
        "mute" => flag().map(EngineCommand::Mute),
        "volume" => number().map(EngineCommand::Volume),
        "speed" => number().map(EngineCommand::Speed),
        "subtitle-delay" => number().map(EngineCommand::SubtitleDelay),
        "seek" => finite(command.get("position")).map(EngineCommand::Seek),
        "audio" => track_id(command.get("id")).map(EngineCommand::Audio),
        "subtitle" => match command.get("id") {
            Some(Value::Null) => Some(EngineCommand::Subtitle(None)),
            id => track_id(id).map(|id| EngineCommand::Subtitle(Some(id))),
        },
        "subtitle-add" => subtitle_add(command),
        "subtitle-style" => subtitle_style(command),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn keeps_the_audio_and_subtitle_tracks() {
        let json = json!([
            { "id": 1, "type": "video", "selected": true },
            { "id": 1, "type": "audio", "lang": "eng", "title": "Stereo", "selected": true },
            { "id": 2, "type": "audio", "lang": "fre" },
            { "id": 1, "type": "sub", "lang": "eng", "external": false },
            { "id": 2, "type": "sub", "external": true, "external-filename": "https://subs.example/fr.srt", "selected": true },
        ])
        .to_string();
        let tracks = parse_tracks(&json);
        assert_eq!(tracks.len(), 4);
        assert_eq!(tracks[0].title, "Stereo");
        assert!(tracks[0].selected);
        assert!(!tracks[1].selected);
        assert_eq!(tracks[2].external, None);
        assert_eq!(
            tracks[3].external.as_deref(),
            Some("https://subs.example/fr.srt")
        );
        assert!(parse_tracks("not json").is_empty());
        assert!(parse_tracks(r#"{"id":1}"#).is_empty());
    }

    #[test]
    fn takes_track_picks_by_positive_integer_id() {
        assert_eq!(
            parse_engine_command(&json!({ "op": "audio", "id": 2 })),
            Some(EngineCommand::Audio(2))
        );
        assert_eq!(
            parse_engine_command(&json!({ "op": "subtitle", "id": null })),
            Some(EngineCommand::Subtitle(None))
        );
        assert_eq!(
            parse_engine_command(&json!({ "op": "audio", "id": 0 })),
            None
        );
        assert_eq!(
            parse_engine_command(&json!({ "op": "audio", "id": "2" })),
            None
        );
        assert_eq!(
            parse_engine_command(&json!({ "op": "subtitle", "id": 1.5 })),
            None
        );
    }

    #[test]
    fn adds_only_an_http_subtitle_with_a_plain_language() {
        assert_eq!(
            parse_engine_command(
                &json!({ "op": "subtitle-add", "url": "https://subs.example/fr.srt", "lang": "fr" })
            ),
            Some(EngineCommand::SubtitleAdd {
                url: "https://subs.example/fr.srt".into(),
                lang: "fr".into()
            })
        );
        for command in [
            json!({ "op": "subtitle-add", "url": "file:///etc/passwd", "lang": "fr" }),
            json!({ "op": "subtitle-add", "url": "https://a.example/x\nquit", "lang": "fr" }),
            json!({ "op": "subtitle-add", "url": "https://a.example/x", "lang": "fr\nquit" }),
        ] {
            assert_eq!(parse_engine_command(&command), None);
        }
    }

    #[test]
    fn takes_a_style_only_with_a_known_size_and_hex_colour() {
        let style = json!({ "op": "subtitle-style", "size": "large", "color": "#ffcc00", "background": true, "outline": false });
        assert!(parse_engine_command(&style).is_some());
        let mut huge = style.clone();
        huge["size"] = json!("huge");
        assert_eq!(parse_engine_command(&huge), None);
        let mut red = style;
        red["color"] = json!("red; quit");
        assert_eq!(parse_engine_command(&red), None);
    }

    #[test]
    fn refuses_non_finite_numbers_and_unknown_ops() {
        assert_eq!(
            parse_engine_command(&json!({ "op": "seek", "position": "10" })),
            None
        );
        assert_eq!(parse_engine_command(&json!({ "op": "quit" })), None);
        assert_eq!(parse_engine_command(&json!("pause")), None);
    }
}
