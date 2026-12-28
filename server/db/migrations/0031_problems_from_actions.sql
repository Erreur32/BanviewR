-- Problems were sent with the manual actions: the channels that took them keep receiving both
UPDATE `webhooks` SET `on_problems` = `on_actions`;
