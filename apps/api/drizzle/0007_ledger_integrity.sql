CREATE OR REPLACE FUNCTION enforce_journal_entry_balanced() RETURNS trigger AS $$
DECLARE
  target_entry uuid;
  debit_total numeric;
  credit_total numeric;
  line_count integer;
BEGIN
  IF TG_TABLE_NAME = 'journal_entries' THEN
    target_entry := NEW.id;
  ELSE
    target_entry := COALESCE(NEW.journal_entry_id, OLD.journal_entry_id);
  END IF;
  SELECT COALESCE(SUM(debit), 0), COALESCE(SUM(credit), 0), COUNT(*)
    INTO debit_total, credit_total, line_count
    FROM journal_lines WHERE journal_entry_id = target_entry;
  IF line_count < 2 OR debit_total <> credit_total THEN
    RAISE EXCEPTION 'Journal entry % is not balanced (debit %, credit %, lines %)', target_entry, debit_total, credit_total, line_count;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_balanced
AFTER INSERT ON journal_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_journal_entry_balanced();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_lines_balanced
AFTER INSERT OR UPDATE OR DELETE ON journal_lines
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION enforce_journal_entry_balanced();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION prevent_posted_ledger_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Posted journal entries and lines are immutable; create a reversing entry instead';
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER journal_entries_immutable
BEFORE UPDATE OR DELETE ON journal_entries
FOR EACH ROW EXECUTE FUNCTION prevent_posted_ledger_mutation();
--> statement-breakpoint
CREATE TRIGGER journal_lines_immutable
BEFORE UPDATE OR DELETE ON journal_lines
FOR EACH ROW EXECUTE FUNCTION prevent_posted_ledger_mutation();
