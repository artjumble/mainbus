CREATE TABLE `ticket_reorders` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`orchestrator_run_id` text NOT NULL,
	`column` text NOT NULL,
	`at` text NOT NULL,
	`placement` text NOT NULL,
	`moved` text NOT NULL,
	`before` text NOT NULL,
	`after` text NOT NULL,
	`next_up` text,
	`undone_at` text,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`orchestrator_run_id`) REFERENCES `orchestrator_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `ticket_reorders_workspace_idx` ON `ticket_reorders` (`workspace_id`);