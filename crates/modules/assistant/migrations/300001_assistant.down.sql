DROP FUNCTION assistant_cleanup();
DROP FUNCTION support_reply(uuid, text, text, text, text, text);
DROP FUNCTION support_sent(uuid, text, text, text);
DROP FUNCTION support_pending(text, integer);
DROP FUNCTION support_bind(text, text, text);
DROP FUNCTION support_code_new(text);
DROP TRIGGER IF EXISTS sync_capture ON import_doubts;
DROP TABLE ai_server_config, support_codes, support_chats, ticket_deliveries, ai_spend, ticket_messages, tickets, kb_votes, kb_articles,
    ai_drafts, ai_messages, ai_dialogs;
