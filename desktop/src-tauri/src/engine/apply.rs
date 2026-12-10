// A command from the page, as the mpv properties and commands it sets.

use super::command::{EngineCommand, EngineTrack};
use super::native::{Native, Player};

/// Past 100 is the boost: the page's volume goes up to 3.
pub const MAX_VOLUME: f64 = 300.0;

pub fn apply(native: &Native, player: Player, tracks: &[EngineTrack], command: &EngineCommand) {
    match command {
        EngineCommand::Pause(value) => {
            native.set(player, "pause", if *value { "yes" } else { "no" })
        }
        EngineCommand::Seek(position) => {
            native.command(
                player,
                &["seek", &position.max(0.0).to_string(), "absolute+keyframes"],
            );
        }
        EngineCommand::Volume(value) => native.set(
            player,
            "volume",
            &(value * 100.0).clamp(0.0, MAX_VOLUME).to_string(),
        ),
        EngineCommand::Mute(value) => native.set(player, "mute", if *value { "yes" } else { "no" }),
        EngineCommand::Speed(value) => {
            native.set(player, "speed", &value.clamp(0.25, 4.0).to_string())
        }
        EngineCommand::Audio(id) => native.set(player, "aid", &id.to_string()),
        EngineCommand::Subtitle(id) => native.set(
            player,
            "sid",
            &id.map_or_else(|| "no".to_string(), |id| id.to_string()),
        ),
        EngineCommand::SubtitleAdd { url, lang } => {
            let added = tracks.iter().find(|track| {
                track.kind == "sub" && track.external.as_deref() == Some(url.as_str())
            });
            match added {
                Some(track) => native.set(player, "sid", &track.id.to_string()),
                None => {
                    native.command(player, &["sub-add", url, "select", lang, lang]);
                }
            }
        }
        EngineCommand::SubtitleDelay(value) => {
            native.set(player, "sub-delay", &value.clamp(-60.0, 60.0).to_string())
        }
        EngineCommand::SubtitleStyle {
            size,
            color,
            background,
            outline,
        } => {
            native.set(player, "sub-scale", &size.scale().to_string());
            native.set(player, "sub-color", color);
            native.set(
                player,
                "sub-border-style",
                if *background {
                    "background-box"
                } else {
                    "outline-and-shadow"
                },
            );
            native.set(
                player,
                "sub-back-color",
                if *background {
                    "#99000000"
                } else {
                    "#00000000"
                },
            );
            native.set(
                player,
                "sub-outline-size",
                if *outline || !*background { "3" } else { "0" },
            );
        }
    }
}
