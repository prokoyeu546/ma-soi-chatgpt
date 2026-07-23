CREATE TABLE `actions` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`round` integer NOT NULL,
	`phase` text NOT NULL,
	`actor_id` text NOT NULL,
	`action_type` text NOT NULL,
	`target_id` text,
	`payload` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `actions_turn_actor_unique` ON `actions` (`room_id`,`round`,`phase`,`actor_id`,`action_type`);--> statement-breakpoint
CREATE INDEX `actions_turn_idx` ON `actions` (`room_id`,`round`,`phase`);--> statement-breakpoint
CREATE TABLE `players` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`token` text NOT NULL,
	`name` text NOT NULL,
	`seat` integer NOT NULL,
	`role` text,
	`team` text,
	`alive` integer DEFAULT true NOT NULL,
	`guard_last_target_id` text,
	`witch_heal_available` integer DEFAULT true NOT NULL,
	`witch_poison_available` integer DEFAULT true NOT NULL,
	`joined_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `players_token_unique` ON `players` (`token`);--> statement-breakpoint
CREATE UNIQUE INDEX `players_room_seat_unique` ON `players` (`room_id`,`seat`);--> statement-breakpoint
CREATE INDEX `players_room_idx` ON `players` (`room_id`);--> statement-breakpoint
CREATE TABLE `rooms` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text NOT NULL,
	`host_player_id` text,
	`status` text DEFAULT 'lobby' NOT NULL,
	`phase` text DEFAULT 'lobby' NOT NULL,
	`round` integer DEFAULT 0 NOT NULL,
	`phase_version` integer DEFAULT 0 NOT NULL,
	`pending_wolf_target_id` text,
	`announcement` text DEFAULT 'Phòng đã được tạo.' NOT NULL,
	`winner` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `rooms_code_unique` ON `rooms` (`code`);--> statement-breakpoint
CREATE TABLE `votes` (
	`id` text PRIMARY KEY NOT NULL,
	`room_id` text NOT NULL,
	`round` integer NOT NULL,
	`voter_id` text NOT NULL,
	`target_id` text NOT NULL,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `votes_turn_voter_unique` ON `votes` (`room_id`,`round`,`voter_id`);--> statement-breakpoint
CREATE INDEX `votes_turn_idx` ON `votes` (`room_id`,`round`);