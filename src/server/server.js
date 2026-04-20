/*jslint bitwise: true, node: true */
'use strict';

const express = require('express');
const app = express();
const http = require('http').Server(app);
const io = require('socket.io')(http);
const SAT = require('sat');

const gameLogic = require('./game-logic');
const loggingRepositry = require('./repositories/logging-repository');
const chatRepository = require('./repositories/chat-repository');
const config = require('../../config');
const util = require('./lib/util');
const mapUtils = require('./map/map');
const {getPosition} = require("./lib/entityUtils");
const { BotManager } = require('./bot');

let map = new mapUtils.Map(config);

// Bot manager
let botManager = null;
if (config.botsEnabled) {
    botManager = new BotManager(config);
}

let sockets = {};
let spectators = [];
let spectatorTargets = {}; // socketId -> playerId being spectated
const INIT_MASS_LOG = util.mathLog(config.defaultPlayerMass, config.slowBase);

let leaderboard = [];
let leaderboardChanged = false;
let lastLeaderboardSend = 0;
const LEADERBOARD_THROTTLE_MS = 500; // Send leaderboard updates at most every 500ms

const Vector = SAT.Vector;

app.use(express.static(__dirname + '/../client'));

io.on('connection', function (socket) {
    let type = socket.handshake.query.type;
    console.log('User has connected: ', type);
    switch (type) {
        case 'player':
            addPlayer(socket);
            break;
        case 'spectator':
            addSpectator(socket);
            break;
        default:
            console.log('Unknown user type, not doing anything.');
    }
});

function generateSpawnpoint() {
    let radius = util.massToRadius(config.defaultPlayerMass);
    return getPosition(config.newPlayerInitialPosition === 'farthest', radius, map.players.data)
}


const addPlayer = (socket) => {
    var currentPlayer = new mapUtils.playerUtils.Player(socket.id);

    socket.on('gotit', function (clientPlayerData) {
        console.log('[INFO] Player ' + clientPlayerData.name + ' connecting!');
        currentPlayer.init(generateSpawnpoint(), config.defaultPlayerMass);

        if (map.players.findIndexByID(socket.id) > -1) {
            console.log('[INFO] Player ID is already connected, kicking.');
            socket.disconnect();
        } else if (!util.validNick(clientPlayerData.name)) {
            socket.emit('kick', 'Invalid username.');
            socket.disconnect();
        } else {
            console.log('[INFO] Player ' + clientPlayerData.name + ' connected!');
            sockets[socket.id] = socket;

            const sanitizedName = clientPlayerData.name.replace(/(<([^>]+)>)/ig, '');
            clientPlayerData.name = sanitizedName;

            currentPlayer.clientProvidedData(clientPlayerData);
            map.players.pushNew(currentPlayer);
            io.emit('playerJoin', { name: currentPlayer.name });
            console.log('Total players: ' + map.players.data.length);
        }

    });

    socket.on('pingcheck', () => {
        socket.emit('pongcheck');
    });

    socket.on('windowResized', (data) => {
        currentPlayer.screenWidth = data.screenWidth;
        currentPlayer.screenHeight = data.screenHeight;
    });

    socket.on('respawn', () => {
        map.players.removePlayerByID(currentPlayer.id);
        // Remove from spectators if they were spectating
        const spectatorIndex = spectators.indexOf(socket.id);
        if (spectatorIndex > -1) {
            spectators.splice(spectatorIndex, 1);
        }
        socket.emit('welcome', currentPlayer, {
            width: config.gameWidth,
            height: config.gameHeight
        });
        console.log('[INFO] User ' + currentPlayer.name + ' has respawned');
    });

    // Handle player wanting to spectate after death
    socket.on('startSpectating', () => {
        // Add to spectators list if not already there
        if (spectators.indexOf(socket.id) === -1) {
            spectators.push(socket.id);
            console.log('[INFO] Player started spectating. Total spectators: ' + spectators.length);
        }
    });

    // Send all players list for spectators
    socket.on('requestAllPlayers', () => {
        // Send complete list of all players (for spectator cycling)
        const allPlayers = map.players.data.map(p => ({
            id: p.id,
            name: p.name || 'Unnamed',
            hue: p.hue,
            x: p.x,
            y: p.y,
            cells: p.cells,
            massTotal: Math.round(p.massTotal),
            isBot: p.isBot || false
        }));
        socket.emit('allPlayersList', allPlayers);
    });

    // Spectator sets their target player
    socket.on('spectatePlayer', (playerId) => {
        spectatorTargets[socket.id] = playerId;
    });

    socket.on('disconnect', () => {
        map.players.removePlayerByID(currentPlayer.id);
        console.log('[INFO] User ' + currentPlayer.name + ' has disconnected');
        socket.broadcast.emit('playerDisconnect', { name: currentPlayer.name });
    });

    socket.on('playerChat', (data) => {
        var _sender = data.sender.replace(/(<([^>]+)>)/ig, '');
        var _message = data.message.replace(/(<([^>]+)>)/ig, '');

        if (config.logChat === 1) {
            console.log('[CHAT] [' + (new Date()).getHours() + ':' + (new Date()).getMinutes() + '] ' + _sender + ': ' + _message);
        }

        socket.broadcast.emit('serverSendPlayerChat', {
            sender: currentPlayer.name,
            message: _message.substring(0, 35)
        });

        chatRepository.logChatMessage(_sender, _message, currentPlayer.ipAddress)
            .catch((err) => console.error("Error when attempting to log chat message", err));
    });

    socket.on('pass', async (data) => {
        const password = data[0];
        if (password === config.adminPass) {
            console.log('[ADMIN] ' + currentPlayer.name + ' just logged in as an admin.');
            socket.emit('serverMSG', 'Welcome back ' + currentPlayer.name);
            socket.broadcast.emit('serverMSG', currentPlayer.name + ' just logged in as an admin.');
            currentPlayer.admin = true;
        } else {
            console.log('[ADMIN] ' + currentPlayer.name + ' attempted to log in with the incorrect password: ' + password);

            socket.emit('serverMSG', 'Password incorrect, attempt logged.');

            loggingRepositry.logFailedLoginAttempt(currentPlayer.name, currentPlayer.ipAddress)
                .catch((err) => console.error("Error when attempting to log failed login attempt", err));
        }
    });

    socket.on('kick', (data) => {
        if (!currentPlayer.admin) {
            socket.emit('serverMSG', 'You are not permitted to use this command.');
            return;
        }

        var reason = '';
        var worked = false;
        for (let playerIndex in map.players.data) {
            let player = map.players.data[playerIndex];
            if (player.name === data[0] && !player.admin && !worked) {
                if (data.length > 1) {
                    for (var f = 1; f < data.length; f++) {
                        if (f === data.length) {
                            reason = reason + data[f];
                        }
                        else {
                            reason = reason + data[f] + ' ';
                        }
                    }
                }
                if (reason !== '') {
                    console.log('[ADMIN] User ' + player.name + ' kicked successfully by ' + currentPlayer.name + ' for reason ' + reason);
                }
                else {
                    console.log('[ADMIN] User ' + player.name + ' kicked successfully by ' + currentPlayer.name);
                }
                socket.emit('serverMSG', 'User ' + player.name + ' was kicked by ' + currentPlayer.name);
                sockets[player.id].emit('kick', reason);
                sockets[player.id].disconnect();
                map.players.removePlayerByIndex(playerIndex);
                worked = true;
            }
        }
        if (!worked) {
            socket.emit('serverMSG', 'Could not locate user or user is an admin.');
        }
    });

    // Heartbeat function, update everytime.
    socket.on('0', (target) => {
        currentPlayer.lastHeartbeat = new Date().getTime();
        if (target.x !== currentPlayer.x || target.y !== currentPlayer.y) {
            currentPlayer.target = target;
        }
    });

    socket.on('1', function () {
        // Fire food.
        const minCellMass = config.defaultPlayerMass + config.fireFood;
        for (let i = 0; i < currentPlayer.cells.length; i++) {
            if (currentPlayer.cells[i].mass >= minCellMass) {
                currentPlayer.changeCellMass(i, -config.fireFood);
                map.massFood.addNew(currentPlayer, i, config.fireFood);
            }
        }
    });

    socket.on('2', () => {
        currentPlayer.userSplit(config.limitSplit, config.defaultPlayerMass);
    });

    // Debug: add/remove mass
    socket.on('debugAddMass', (amount) => {
        for (let i = 0; i < currentPlayer.cells.length; i++) {
            currentPlayer.cells[i].addMass(amount);
            if (currentPlayer.cells[i].mass < config.defaultPlayerMass) {
                currentPlayer.cells[i].setMass(config.defaultPlayerMass);
            }
        }
        // Recalculate total mass
        currentPlayer.massTotal = currentPlayer.cells.reduce((sum, cell) => sum + cell.mass, 0);
    });

    // Speed boost - consumes mass while active
    socket.on('boost', (active) => {
        currentPlayer.boosting = active;
    });

    // Magnet mode - attracts nearby food
    socket.on('magnet', () => {
        if (!currentPlayer.magnetCooldown) {
            currentPlayer.magnetActive = true;
            currentPlayer.magnetCooldown = true;
            socket.emit('magnetStart');

            // Magnet lasts 3 seconds
            setTimeout(() => {
                currentPlayer.magnetActive = false;
                socket.emit('magnetEnd');

                // Cooldown is 10 seconds total (7 more after effect ends)
                setTimeout(() => {
                    currentPlayer.magnetCooldown = false;
                    socket.emit('magnetReady');
                }, 7000);
            }, 3000);
        }
    });
}

const addSpectator = (socket) => {
    socket.on('gotit', function () {
        sockets[socket.id] = socket;
        spectators.push(socket.id);
        io.emit('playerJoin', { name: '' });
    });

    socket.emit("welcome", {}, {
        width: config.gameWidth,
        height: config.gameHeight
    });
}

const tickPlayer = (currentPlayer) => {
    // Skip heartbeat check for bots
    if (!currentPlayer.isBot) {
        if (currentPlayer.lastHeartbeat < new Date().getTime() - config.maxHeartbeatInterval) {
            sockets[currentPlayer.id].emit('kick', 'Last heartbeat received over ' + config.maxHeartbeatInterval + ' ago.');
            sockets[currentPlayer.id].disconnect();
        }
    }

    currentPlayer.move(config.slowBase, config.gameWidth, config.gameHeight, INIT_MASS_LOG, config.defaultPlayerMass);

    const isEntityInsideCircle = (point, circle) => {
        return SAT.pointInCircle(new Vector(point.x, point.y), circle);
    };

    const canEatMass = (cell, cellCircle, cellIndex, mass) => {
        if (isEntityInsideCircle(mass, cellCircle)) {
            if (mass.id === currentPlayer.id && mass.speed > 0 && cellIndex === mass.num)
                return false;
            if (cell.mass > mass.mass * 1.1)
                return true;
        }

        return false;
    };

    const canEatVirus = (cell, cellCircle, virus) => {
        return virus.mass < cell.mass && isEntityInsideCircle(virus, cellCircle)
    }

    const cellsToSplit = [];
    for (let cellIndex = 0; cellIndex < currentPlayer.cells.length; cellIndex++) {
        const currentCell = currentPlayer.cells[cellIndex];

        const cellCircle = currentCell.toCircle();

        const eatenFoodIndexes = util.getIndexes(map.food.data, food => isEntityInsideCircle(food, cellCircle));
        const eatenMassIndexes = util.getIndexes(map.massFood.data, mass => canEatMass(currentCell, cellCircle, cellIndex, mass));
        const eatenVirusIndexes = util.getIndexes(map.viruses.data, virus => canEatVirus(currentCell, cellCircle, virus));

        if (eatenVirusIndexes.length > 0) {
            cellsToSplit.push(cellIndex);
            map.viruses.delete(eatenVirusIndexes)
        }

        let massGained = eatenMassIndexes.reduce((acc, index) => acc + map.massFood.data[index].mass, 0);

        map.food.delete(eatenFoodIndexes);
        map.massFood.remove(eatenMassIndexes);
        massGained += (eatenFoodIndexes.length * config.foodMass);
        currentPlayer.changeCellMass(cellIndex, massGained);
    }
    currentPlayer.virusSplit(cellsToSplit, config.limitSplit, config.defaultPlayerMass);
};

const tickGame = () => {
    // Update bot AI before movement
    if (botManager) {
        botManager.updateAllBots(
            map.food.data,
            map.players.data,
            config.gameWidth,
            config.gameHeight
        );
    }

    map.players.data.forEach(tickPlayer);
    map.massFood.move(config.gameWidth, config.gameHeight);

    // Magnet mode - attract food to players with magnet active (velocity-based for smooth deceleration)
    map.players.data.forEach(player => {
        if (player.magnetActive) {
            const magnetRadius = 300; // Attraction range
            const magnetAccel = 1.2;  // Acceleration toward player (adds to velocity)

            for (let cell of player.cells) {
                // Attract regular food
                for (let food of map.food.data) {
                    const dx = cell.x - food.x;
                    const dy = cell.y - food.y;
                    const dist = Math.sqrt(dx * dx + dy * dy);

                    if (dist < magnetRadius && dist > 0) {
                        // Add velocity toward cell (acceleration)
                        const strength = magnetAccel * (1 - dist / magnetRadius);
                        food.vx += (dx / dist) * strength;
                        food.vy += (dy / dist) * strength;
                        // Cap max velocity
                        const maxVel = 12;
                        const vel = Math.sqrt(food.vx * food.vx + food.vy * food.vy);
                        if (vel > maxVel) {
                            food.vx = (food.vx / vel) * maxVel;
                            food.vy = (food.vy / vel) * maxVel;
                        }
                    }
                }
            }
        }
    });

    // Update food positions (applies velocity and damping for smooth deceleration)
    map.food.updatePositions(0.94);

    map.players.handleCollisions(function (gotEaten, eater) {
        const cellGotEaten = map.players.getCell(gotEaten.playerIndex, gotEaten.cellIndex);

        map.players.data[eater.playerIndex].changeCellMass(eater.cellIndex, cellGotEaten.mass);

        const playerDied = map.players.removeCell(gotEaten.playerIndex, gotEaten.cellIndex);
        if (playerDied) {
            let playerGotEaten = map.players.data[gotEaten.playerIndex];
            let killerPlayer = map.players.data[eater.playerIndex];

            // Broadcast kill feed to all players
            io.emit('killFeed', {
                killer: killerPlayer ? (killerPlayer.name || 'Unnamed') : 'Unknown',
                victim: playerGotEaten.name || 'Unnamed',
                killerHue: killerPlayer ? killerPlayer.hue : 0,
                victimHue: playerGotEaten.hue
            });

            io.emit('playerDied', { name: playerGotEaten.name });

            // Handle bot death vs player death
            if (playerGotEaten.isBot) {
                // Bot died - just remove from player list, botManager will clean up
                map.players.removePlayerByIndex(gotEaten.playerIndex);
            } else {
                // Real player died - send killer info so they can spectate
                sockets[playerGotEaten.id].emit('RIP', {
                    visibleName: killerPlayer ? killerPlayer.name : null,
                    visibleId: killerPlayer ? killerPlayer.id : null
                });
                map.players.removePlayerByIndex(gotEaten.playerIndex);
            }
        }
    });

    // Clean up dead bots and respawn if needed
    if (botManager) {
        botManager.cleanupDeadBots(map.players);
    }

};

const calculateLeaderboard = () => {
    const topPlayers = map.players.getTopPlayers();

    if (leaderboard.length !== topPlayers.length) {
        leaderboard = topPlayers;
        leaderboardChanged = true;
    } else {
        for (let i = 0; i < leaderboard.length; i++) {
            if (leaderboard[i].id !== topPlayers[i].id || leaderboard[i].mass !== topPlayers[i].mass) {
                leaderboard = topPlayers;
                leaderboardChanged = true;
                break;
            }
        }
    }
}

const gameloop = () => {
    if (map.players.data.length > 0) {
        calculateLeaderboard();
        map.players.shrinkCells(config.massLossRate, config.defaultPlayerMass, config.minMassLoss);
    }

    map.balanceMass(config.foodMass, config.gameMass, config.maxFood, config.maxVirus);
};

const sendUpdates = () => {
    spectators.forEach(updateSpectator);

    // Throttle leaderboard updates for performance
    const now = Date.now();
    const shouldSendLeaderboard = leaderboardChanged && (now - lastLeaderboardSend >= LEADERBOARD_THROTTLE_MS);

    map.enumerateWhatPlayersSee(function (playerData, visiblePlayers, visibleFood, visibleMass, visibleViruses) {
        // Skip bots - they don't have sockets
        if (playerData.isBot) return;

        sockets[playerData.id].emit('serverTellPlayerMove', playerData, visiblePlayers, visibleFood, visibleMass, visibleViruses);
        if (shouldSendLeaderboard) {
            sendLeaderboard(sockets[playerData.id]);
        }
    });

    if (shouldSendLeaderboard) {
        lastLeaderboardSend = now;
        leaderboardChanged = false;
    }
};

const sendLeaderboard = (socket) => {
    socket.emit('leaderboard', {
        players: map.players.data.length,
        leaderboard
    });
}
const updateSpectator = (socketID) => {
    // Find the player this spectator is watching
    const targetPlayerId = spectatorTargets[socketID];
    let targetPlayer = null;

    if (targetPlayerId) {
        targetPlayer = map.players.data.find(p => p.id === targetPlayerId);
    }

    // Default to first player if no target or target is dead
    if (!targetPlayer && map.players.data.length > 0) {
        targetPlayer = map.players.data[0];
        spectatorTargets[socketID] = targetPlayer.id;
    }

    let playerData = {
        x: targetPlayer ? targetPlayer.x : config.gameWidth / 2,
        y: targetPlayer ? targetPlayer.y : config.gameHeight / 2,
        cells: [],
        massTotal: 0,
        hue: 100,
        id: socketID,
        name: '',
        screenWidth: 1920,
        screenHeight: 1080
    };

    sockets[socketID].emit('serverTellPlayerMove', playerData, map.players.data, map.food.data, map.massFood.data, map.viruses.data);
    if (leaderboardChanged) {
        sendLeaderboard(sockets[socketID]);
    }
}

setInterval(tickGame, 1000 / 60);
setInterval(gameloop, 1000);
setInterval(sendUpdates, 1000 / config.networkUpdateFactor);

// Send all food positions for minimap (less frequent to save bandwidth)
setInterval(() => {
    // Create lightweight food data for minimap (just x, y positions)
    const minimapFood = map.food.data.map(f => ({ x: f.x, y: f.y }));
    const minimapViruses = map.viruses.data.map(v => ({ x: v.x, y: v.y }));

    // Send to all connected players
    for (let socketID in sockets) {
        if (sockets[socketID]) {
            sockets[socketID].emit('minimapData', { food: minimapFood, viruses: minimapViruses });
        }
    }
}, 1000); // Update minimap every second

// Bot spawning
if (config.botsEnabled && botManager) {
    // Spawn initial bots
    for (let i = 0; i < config.maxBots; i++) {
        botManager.spawnBot(map.players, generateSpawnpoint, config.defaultPlayerMass);
    }

    // Respawn bots periodically if they die
    setInterval(() => {
        const currentBotCount = botManager.getBotCount();
        if (currentBotCount < config.maxBots) {
            botManager.spawnBot(map.players, generateSpawnpoint, config.defaultPlayerMass);
            console.log(`Bot spawned. Total bots: ${botManager.getBotCount()}`);
        }
    }, config.botSpawnInterval || 5000);
}

// Don't touch, IP configurations.
var ipaddress = process.env.OPENSHIFT_NODEJS_IP || process.env.IP || config.host;
var serverport = process.env.OPENSHIFT_NODEJS_PORT || process.env.PORT || config.port;
http.listen(serverport, ipaddress, () => console.log('[DEBUG] Listening on ' + ipaddress + ':' + serverport));
