CREATE TABLE `auto_approvals` (
	`id` text PRIMARY KEY NOT NULL,
	`workspace_id` text NOT NULL,
	`ticket_id` text NOT NULL,
	`agent_run_id` text NOT NULL,
	`role` text NOT NULL,
	`tool` text NOT NULL,
	`command` text,
	`path` text,
	`input` text,
	`reason` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`workspace_id`) REFERENCES `workspaces`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`ticket_id`) REFERENCES `tickets`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`agent_run_id`) REFERENCES `agent_runs`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `auto_approvals_workspace_idx` ON `auto_approvals` (`workspace_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `auto_approvals_ticket_idx` ON `auto_approvals` (`ticket_id`);