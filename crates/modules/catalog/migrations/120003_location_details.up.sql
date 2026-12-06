-- Места хранения (ADR-0016): описание («у примерочной») и отметка печати метки — для «Только новые, без меток».
ALTER TABLE locations
    ADD COLUMN description text CHECK (char_length(description) <= 60),
    ADD COLUMN label_printed_at timestamptz;
