"use strict";

const { v4: uuidv4 } = require('uuid');
const { Player, Cell } = require('./map/player');

// Bot names pool
const BOT_NAMES = [
    'Chomper', 'Nibbler', 'Blobby', 'Muncher', 'Gobbler',
    'Snacker', 'Gulper', 'Slimer', 'Bouncer', 'Rolly',
    'Bubbles', 'Squish', 'Jelly', 'Wiggles', 'Pudge',
    'Chunk', 'Bloat', 'Puff', 'Squishy', 'Gloop',
    'Nom', 'Yum', 'Burp', 'Gulp', 'Munch',
    'Fatty', 'BigBoy', 'Tiny', 'Speedy', 'Lazy'
];

class Bot extends Player {
    constructor(config) {
        const botId = 'bot_' + uuidv4();
        super(botId);

        this.isBot = true;
        this.name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)] + Math.floor(Math.random() * 100);
        this.config = config;

        // AI state
        this.state = 'wander'; // wander, chase_food, flee, chase_player
        this.stateTimer = 0;
        this.wanderAngle = Math.random() * Math.PI * 2;

        // Simulate screen size for visibility calculations
        this.screenWidth = 1920;
        this.screenHeight = 1080;
    }

    // AI update - called each tick
    updateAI(foodList, playersList, gameWidth, gameHeight) {
        if (this.cells.length === 0) return;

        const myCell = this.cells[0];
        const myX = myCell.x;
        const myY = myCell.y;
        const myRadius = myCell.radius;
        const myMass = this.massTotal;

        // Find nearest food
        let nearestFood = null;
        let nearestFoodDist = Infinity;

        for (const food of foodList) {
            const dx = food.x - myX;
            const dy = food.y - myY;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < nearestFoodDist) {
                nearestFoodDist = dist;
                nearestFood = food;
            }
        }

        // Find threats (bigger players) and prey (smaller players)
        let nearestThreat = null;
        let nearestThreatDist = Infinity;
        let nearestPrey = null;
        let nearestPreyDist = Infinity;

        for (const player of playersList) {
            if (player.id === this.id) continue;
            if (player.cells.length === 0) continue;

            const playerCell = player.cells[0];
            const dx = playerCell.x - myX;
            const dy = playerCell.y - myY;
            const dist = Math.sqrt(dx * dx + dy * dy);

            // Threat: player is bigger by 10%+
            if (player.massTotal > myMass * 1.1) {
                if (dist < nearestThreatDist && dist < 400) {
                    nearestThreatDist = dist;
                    nearestThreat = player;
                }
            }
            // Prey: player is smaller by 10%+
            else if (player.massTotal < myMass * 0.9) {
                if (dist < nearestPreyDist && dist < 300) {
                    nearestPreyDist = dist;
                    nearestPrey = player;
                }
            }
        }

        // Decision making
        this.stateTimer--;

        // Priority 1: Flee from threats
        if (nearestThreat && nearestThreatDist < 300) {
            this.state = 'flee';
            const threatCell = nearestThreat.cells[0];
            // Move away from threat
            this.target.x = myX - (threatCell.x - myX) * 2;
            this.target.y = myY - (threatCell.y - myY) * 2;
        }
        // Priority 2: Chase prey if we're big enough
        else if (nearestPrey && myMass > 50 && nearestPreyDist < 200) {
            this.state = 'chase_player';
            const preyCell = nearestPrey.cells[0];
            this.target.x = preyCell.x - myX;
            this.target.y = preyCell.y - myY;
        }
        // Priority 3: Chase food
        else if (nearestFood && nearestFoodDist < 500) {
            this.state = 'chase_food';
            this.target.x = nearestFood.x - myX;
            this.target.y = nearestFood.y - myY;
        }
        // Default: Wander
        else {
            if (this.stateTimer <= 0 || this.state !== 'wander') {
                this.state = 'wander';
                this.stateTimer = 60 + Math.random() * 120; // 1-3 seconds
                this.wanderAngle += (Math.random() - 0.5) * 1.5;
            }

            // Wander in a direction, but stay in bounds
            const wanderDist = 200;

            // Steer away from edges
            const margin = 200;
            if (myX < margin) this.wanderAngle = 0;
            if (myX > gameWidth - margin) this.wanderAngle = Math.PI;
            if (myY < margin) this.wanderAngle = Math.PI / 2;
            if (myY > gameHeight - margin) this.wanderAngle = -Math.PI / 2;

            this.target.x = Math.cos(this.wanderAngle) * wanderDist;
            this.target.y = Math.sin(this.wanderAngle) * wanderDist;
        }

        // Update position reference
        this.x = myX;
        this.y = myY;
    }
}

class BotManager {
    constructor(config) {
        this.config = config;
        this.bots = [];
        this.maxBots = config.maxBots || 5;
    }

    spawnBot(playerManager, getPosition, defaultPlayerMass) {
        if (this.bots.length >= this.maxBots) return null;

        const bot = new Bot(this.config);
        const position = getPosition();
        bot.init(position, defaultPlayerMass);

        // Add bot to player manager (so it's treated like a regular player)
        playerManager.data.push(bot);
        this.bots.push(bot);

        return bot;
    }

    removeBot(botId, playerManager) {
        const botIndex = this.bots.findIndex(b => b.id === botId);
        if (botIndex !== -1) {
            this.bots.splice(botIndex, 1);
        }

        // Also remove from player manager
        const playerIndex = playerManager.data.findIndex(p => p.id === botId);
        if (playerIndex !== -1) {
            playerManager.data.splice(playerIndex, 1);
        }
    }

    updateAllBots(foodList, playersList, gameWidth, gameHeight) {
        for (const bot of this.bots) {
            bot.updateAI(foodList, playersList, gameWidth, gameHeight);
            bot.setLastHeartbeat(); // Keep bots alive
        }
    }

    // Check if any bots died and remove them
    cleanupDeadBots(playerManager) {
        const deadBots = this.bots.filter(bot => {
            const inPlayerList = playerManager.data.some(p => p.id === bot.id);
            return !inPlayerList;
        });

        for (const deadBot of deadBots) {
            const index = this.bots.findIndex(b => b.id === deadBot.id);
            if (index !== -1) {
                this.bots.splice(index, 1);
            }
        }
    }

    getBots() {
        return this.bots;
    }

    getBotCount() {
        return this.bots.length;
    }
}

module.exports = { Bot, BotManager };
