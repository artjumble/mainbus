CREATE TABLE `ticket_deletions` (
	`ticket_id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`number` integer NOT NULL,
	`deleted_at` text NOT NULL,
	`attachments_path` text,
	`scratch_paths` text,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
ALTER TABLE `workspaces` ADD `last_ticket_number` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
UPDATE `workspaces` SET `last_ticket_number` = coalesce((SELECT max(`number`) FROM `tickets` WHERE `tickets`.`workspace_id` = `workspaces`.`id`), 0);
