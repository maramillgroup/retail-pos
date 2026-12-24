//! Голосовой ввод: запись WAV с компьютера — в текст для поля ввода. Запись нигде не сохраняется.

use platform::{AppError, AppResult};

use crate::llm::{ProviderError, ProviderResult};

/// Самая длинная запись, секунд.
pub const MAX_SECONDS: i64 = 60;

/// Длина записи по заголовку WAV (PCM, 16 бит, моно — так пишет программа); другое — ошибка.
pub fn seconds(wav: &[u8]) -> AppResult<i64> {
    let bad = || AppError::Validation(i18n::tr("speech-format").into());
    if wav.get(..4) != Some(b"RIFF") || wav.get(8..12) != Some(b"WAVE") {
        return Err(bad());
    }
    let rate: [u8; 4] = wav.get(28..32).and_then(|b| b.try_into().ok()).ok_or_else(bad)?;
    let bytes_per_second = i64::from(u32::from_le_bytes(rate));
    let data = i64::try_from(wav.len()).unwrap_or(i64::MAX).saturating_sub(44);
    if bytes_per_second < 8_000 || data <= 0 {
        return Err(bad());
    }
    // Неполная секунда — за целую.
    let n = data.saturating_add(bytes_per_second - 1) / bytes_per_second;
    if n > MAX_SECONDS + 1 {
        return Err(AppError::Validation(i18n::tr("speech-too-long").into()));
    }
    Ok(n)
}

/// Тело ответа службы речи; ошибка — с началом её текста.
pub(crate) async fn http_body(r: reqwest::Response) -> ProviderResult<String> {
    let status = r.status();
    let text = r
        .text()
        .await
        .map_err(|e| ProviderError::Busy(e.without_url().to_string()))?;
    if status.is_success() {
        return Ok(text);
    }
    let why = format!("{status}: {}", text.chars().take(300).collect::<String>());
    if status.is_server_error() || status.as_u16() == 429 {
        Err(ProviderError::Busy(why))
    } else {
        Err(ProviderError::Rejected(why))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav(samples: usize) -> Vec<u8> {
        let mut v = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
        v.extend([16, 0, 0, 0, 1, 0, 1, 0]);
        v.extend(16_000_u32.to_le_bytes());
        v.extend(32_000_u32.to_le_bytes());
        v.extend([2, 0, 16, 0]);
        v.extend(b"data\0\0\0\0");
        v.resize(44 + samples * 2, 0);
        v
    }

    #[test]
    fn length_comes_from_the_header() {
        assert_eq!(seconds(&wav(16_000 * 3)).unwrap(), 3);
        assert_eq!(seconds(&wav(16_000 * 3 + 1)).unwrap(), 4);
        assert!(seconds(&wav(16_000 * 90)).is_err());
        assert!(seconds(b"not a wav").is_err());
    }
}
