//! Claude Code's prompt suggestion, read off its screen. It is never written to the transcript nor
//! sent to a hook: Claude generates it after a turn and paints it, dim, on its empty input line
//! (`❯` + a no-break space + `ESC[2m` text). What you typed yourself is painted plain, so a line with
//! any plain text after the prompt mark holds no suggestion.

/// A screen cell reduced to what matters here: the character and whether it is dim.
pub type Cell = (char, bool);

/// The suggestion on the last input line (`❯ …`) of a screen, with lines following it that are
/// still all dim (a long suggestion wraps).
pub fn from_rows(rows: &[Vec<Cell>]) -> Option<String> {
    let start = rows.iter().rposition(|row| prompt_mark(row).is_some())?;
    let mark = prompt_mark(&rows[start])?;
    let mut text = dim_text(&rows[start][mark + 1..])?;
    for row in &rows[start + 1..] {
        match dim_text(row) {
            Some(more) if !more.is_empty() => {
                text.push(' ');
                text.push_str(&more);
            }
            _ => break,
        }
    }
    let text = text.trim().to_owned();
    (!text.is_empty()).then_some(text)
}

/// Where the prompt mark is, when the row starts with it (after blanks).
fn prompt_mark(row: &[Cell]) -> Option<usize> {
    let first = row.iter().position(|(c, _)| !is_blank(*c))?;
    (row[first].0 == '❯').then_some(first)
}

/// The text of the cells if every visible one is dim; `None` if any is plain (typed by you).
fn dim_text(cells: &[Cell]) -> Option<String> {
    if cells.iter().any(|(c, dim)| !is_blank(*c) && !dim) {
        return None;
    }
    let text: String = cells.iter().map(|(c, _)| if is_blank(*c) { ' ' } else { *c }).collect();
    Some(text.split_whitespace().collect::<Vec<_>>().join(" "))
}

fn is_blank(c: char) -> bool {
    c.is_whitespace() || c == '\u{a0}'
}

/// Rows of cells out of text with ANSI escapes (`tmux capture-pane -e`): only SGR dim (2) and its
/// resets (0, 22, a bare `m`) matter; any other escape is skipped.
pub fn rows_from_ansi(screen: &str) -> Vec<Vec<Cell>> {
    let mut rows = Vec::new();
    for line in screen.lines() {
        let mut row = Vec::new();
        let mut dim = false;
        let mut chars = line.chars().peekable();
        while let Some(c) = chars.next() {
            if c != '\u{1b}' {
                row.push((c, dim));
                continue;
            }
            if chars.peek() != Some(&'[') {
                chars.next();
                continue;
            }
            chars.next();
            let mut params = String::new();
            let mut end = None;
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() || c == '~' || c == '@' {
                    end = Some(c);
                    break;
                }
                params.push(c);
            }
            if end == Some('m') {
                let codes: Vec<&str> = params.split(';').collect();
                // 38;5;n / 48;2;r;g;b carry numbers that are not codes of their own.
                let mut i = 0;
                while i < codes.len() {
                    match codes[i] {
                        "" | "0" | "22" => dim = false,
                        "2" => dim = true,
                        "38" | "48" | "58" => {
                            i += if codes.get(i + 1) == Some(&"5") { 2 } else { 4 };
                        }
                        _ => {}
                    }
                    i += 1;
                }
            }
        }
        rows.push(row);
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As `tmux capture-pane -p -e` printed a real Claude Code screen (2.1, December 2026).
    const SCREEN: &str = "\u{1b}[38;5;246m\u{1b}[48;5;237m❯ \u{1b}[38;5;231mLee el README y dime qué es.\u{1b}[39m\n\
● El README solo contiene el título.\n\
  ¿Quieres que añada una sección de instalación?\n\
────────────────────\n\
\u{1b}[39m❯\u{a0} \u{1b}[2msí, añádela\u{1b}[0m\n\
────────────────────\n\
  ⏵⏵ auto mode on (shift+tab to cycle)";

    #[test]
    fn reads_the_dim_suggestion_on_the_input_line() {
        assert_eq!(from_rows(&rows_from_ansi(SCREEN)).as_deref(), Some("sí, añádela"));
    }

    #[test]
    fn what_you_typed_is_not_a_suggestion() {
        let typed = SCREEN.replace("\u{1b}[2msí, añádela\u{1b}[0m", "hola");
        assert_eq!(from_rows(&rows_from_ansi(&typed)), None);
        let empty = SCREEN.replace("\u{1b}[2msí, añádela\u{1b}[0m", "");
        assert_eq!(from_rows(&rows_from_ansi(&empty)), None);
    }

    #[test]
    fn a_dialog_choice_or_a_colour_code_is_not_dim() {
        let dialog = "  Do you want to proceed?\n ❯ 1. Yes\n   2. No";
        assert_eq!(from_rows(&rows_from_ansi(dialog)), None);
        // 38;5;2 is green, not dim.
        let green = "❯ \u{1b}[38;5;2mnot dim\u{1b}[0m";
        assert_eq!(from_rows(&rows_from_ansi(green)), None);
    }

    #[test]
    fn a_wrapped_suggestion_is_read_whole() {
        let screen = "❯\u{a0}\u{1b}[2mrun the whole test\u{1b}[0m\n  \u{1b}[2msuite now\u{1b}[0m\n────";
        assert_eq!(from_rows(&rows_from_ansi(screen)).as_deref(), Some("run the whole test suite now"));
    }
}
