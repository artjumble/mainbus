-- The board has no Needs you lane any more: a ticket of the user's that was put there goes to In progress.
UPDATE `tickets` SET `manual_column` = 'in_progress' WHERE `owner` = 'human' AND `manual_column` = 'needs_you';
