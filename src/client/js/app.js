var io = require('socket.io-client');
var render = require('./render');
var ChatClient = require('./chat-client');
var Canvas = require('./canvas');
var global = require('./global');

var playerNameInput = document.getElementById('playerNameInput');
var socket;

var debug = function (args) {
    if (console && console.log) {
        console.log(args);
    }
};

if (/Android|webOS|iPhone|iPad|iPod|BlackBerry/i.test(navigator.userAgent)) {
    global.mobile = true;
}

function startGame(type) {
    global.playerName = playerNameInput.value.replace(/(<([^>]+)>)/ig, '').substring(0, 25);
    global.playerType = type;

    global.screen.width = window.innerWidth;
    global.screen.height = window.innerHeight;

    document.getElementById('startMenuWrapper').style.maxHeight = '0px';
    document.getElementById('gameAreaWrapper').style.opacity = 1;
    if (!socket) {
        socket = io({ query: "type=" + type });
        setupSocket(socket);
    }
    if (!global.animLoopHandle)
        animloop();
    socket.emit('respawn');
    window.chat.socket = socket;
    window.chat.registerFunctions();
    window.canvas.socket = socket;
    global.socket = socket;
}

// Checks if the nick chosen contains valid alphanumeric characters (and underscores).
function validNick() {
    var regex = /^\w*$/;
    debug('Regex Test', regex.exec(playerNameInput.value));
    return regex.exec(playerNameInput.value) !== null;
}

window.onload = function () {

    var btn = document.getElementById('startButton'),
        btnS = document.getElementById('spectateButton'),
        nickErrorText = document.querySelector('#startMenu .input-error');

    btnS.onclick = function () {
        startGame('spectator');
    };

    btn.onclick = function () {

        // Checks if the nick is valid.
        if (validNick()) {
            nickErrorText.style.opacity = 0;
            startGame('player');
        } else {
            nickErrorText.style.opacity = 1;
        }
    };

    var settingsMenu = document.getElementById('settingsButton');
    var settings = document.getElementById('settings');

    settingsMenu.onclick = function () {
        if (settings.style.maxHeight == '300px') {
            settings.style.maxHeight = '0px';
        } else {
            settings.style.maxHeight = '300px';
        }
    };

    playerNameInput.addEventListener('keypress', function (e) {
        var key = e.which || e.keyCode;

        if (key === global.KEY_ENTER) {
            if (validNick()) {
                nickErrorText.style.opacity = 0;
                startGame('player');
            } else {
                nickErrorText.style.opacity = 1;
            }
        }
    });
};

// TODO: Break out into GameControls.

var playerConfig = {
    border: 6,
    textColor: '#FFFFFF',
    textBorder: '#000000',
    textBorderSize: 3,
    defaultSize: 30
};

var player = {
    id: -1,
    x: global.screen.width / 2,
    y: global.screen.height / 2,
    screenWidth: global.screen.width,
    screenHeight: global.screen.height,
    target: { x: global.screen.width / 2, y: global.screen.height / 2 }
};
global.player = player;

var foods = [];
var viruses = [];
var fireFood = [];
var users = [];
var leaderboard = [];
var target = { x: player.x, y: player.y };
global.target = target;

window.canvas = new Canvas();
window.chat = new ChatClient();

var visibleBorderSetting = document.getElementById('visBord');
visibleBorderSetting.onchange = settings.toggleBorder;

var showMassSetting = document.getElementById('showMass');
showMassSetting.onchange = settings.toggleMass;

var continuitySetting = document.getElementById('continuity');
continuitySetting.onchange = settings.toggleContinuity;

var roundFoodSetting = document.getElementById('roundFood');
roundFoodSetting.onchange = settings.toggleRoundFood;

var c = window.canvas.cv;
var graph = c.getContext('2d');

$("#feed").click(function () {
    socket.emit('1');
    window.canvas.reenviar = false;
});

$("#split").click(function () {
    socket.emit('2');
    window.canvas.reenviar = false;
});

// Debug buttons for adding/removing mass
$("#addMass").click(function () {
    socket.emit('debugAddMass', 5);
});

$("#removeMass").click(function () {
    socket.emit('debugAddMass', -5);
});

// Smart bot behavior (debug)
var autoBotEnabled = false;
var lastSplitTime = 0;
var lastBoostTime = 0;

$("#toggleAutoEat").click(function () {
    autoBotEnabled = !autoBotEnabled;
    $(this).text('Bot: ' + (autoBotEnabled ? 'ON' : 'OFF'));
    $(this).css('background', autoBotEnabled ? '#4a4' : '#444');
});

// Blob system toggle (B key or button)
$("#toggleBlobSystem").click(function () {
    var useNew = !render.getBlobSystem();
    render.setBlobSystem(useNew);
    $(this).text('Blob: ' + (useNew ? 'New' : 'Old'));
    $(this).css('background', useNew ? '#4a4' : '#444');
});

// Keyboard shortcut for blob toggle (B key)
document.addEventListener('keydown', function(e) {
    if (e.key === 'b' || e.key === 'B') {
        // Don't toggle if typing in chat
        if (document.activeElement.id === 'chatInput') return;

        var useNew = !render.getBlobSystem();
        render.setBlobSystem(useNew);
        $('#toggleBlobSystem').text('Blob: ' + (useNew ? 'New' : 'Old'));
        $('#toggleBlobSystem').css('background', useNew ? '#4a4' : '#444');
    }
});

// Smart bot AI
function smartBotUpdate() {
    if (!autoBotEnabled || !global.gameStart) return;
    if (!player || !player.cells || player.cells.length === 0) return;

    const myMass = player.massTotal || 10;
    const myRadius = player.cells[0] ? player.cells[0].radius : 30;
    const myX = player.x;
    const myY = player.y;
    const now = Date.now();

    // Find threats (bigger players) and prey (smaller players)
    let nearestThreat = null;
    let nearestThreatDist = Infinity;
    let nearestPrey = null;
    let nearestPreyDist = Infinity;
    let bestSplitTarget = null;
    let bestSplitDist = Infinity;

    // Analyze other players
    if (users && users.length > 0) {
        for (let user of users) {
            if (user.name === global.playerName) continue; // Skip self
            if (!user.cells || user.cells.length === 0) continue;

            for (let cell of user.cells) {
                const dx = cell.x - myX;
                const dy = cell.y - myY;
                const dist = Math.sqrt(dx * dx + dy * dy);
                const cellMass = cell.mass || 10;

                // Threat: they can eat us (1.1x bigger)
                if (cellMass > myMass * 1.1) {
                    if (dist < nearestThreatDist) {
                        nearestThreatDist = dist;
                        nearestThreat = { x: cell.x, y: cell.y, mass: cellMass, radius: cell.radius };
                    }
                }
                // Prey: we can eat them (we're 1.1x bigger)
                else if (myMass > cellMass * 1.1) {
                    if (dist < nearestPreyDist) {
                        nearestPreyDist = dist;
                        nearestPrey = { x: cell.x, y: cell.y, mass: cellMass, radius: cell.radius };
                    }
                    // Check if we can split-kill them (we're 2.5x bigger and in range)
                    if (myMass > cellMass * 2.5 && dist < myRadius * 8 && dist > myRadius * 2) {
                        if (dist < bestSplitDist) {
                            bestSplitDist = dist;
                            bestSplitTarget = { x: cell.x, y: cell.y, mass: cellMass };
                        }
                    }
                }
            }
        }
    }

    // Find nearest food
    let nearestFood = null;
    let nearestFoodDist = Infinity;
    if (foods && foods.length > 0) {
        for (let food of foods) {
            const dx = food.x - myX;
            const dy = food.y - myY;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < nearestFoodDist) {
                nearestFoodDist = dist;
                nearestFood = { x: food.x, y: food.y };
            }
        }
    }

    // Find ALL nearby viruses and compute combined avoidance (only dangerous if big enough)
    let virusAvoidX = 0;
    let virusAvoidY = 0;
    let virusCount = 0;
    let nearestVirusDist = Infinity;
    let closeVirusCount = 0;
    const virusDangerRadius = myRadius * 5;

    if (viruses && viruses.length > 0 && myMass > 130) { // Viruses split you if mass > ~130
        for (let virus of viruses) {
            const dx = virus.x - myX;
            const dy = virus.y - myY;
            const dist = Math.sqrt(dx * dx + dy * dy);

            if (dist < virusDangerRadius && dist > 0) {
                // Weight avoidance by proximity (closer = exponentially stronger push)
                const weight = Math.pow(1 - (dist / virusDangerRadius), 2);
                virusAvoidX -= (dx / dist) * weight;
                virusAvoidY -= (dy / dist) * weight;
                virusCount++;

                if (dist < myRadius * 2.5) {
                    closeVirusCount++;
                }
            }

            if (dist < nearestVirusDist) {
                nearestVirusDist = dist;
            }
        }
    }

    // Normalize virus avoidance vector
    let hasVirusThreat = false;
    if (virusCount > 0) {
        const avoidMag = Math.sqrt(virusAvoidX * virusAvoidX + virusAvoidY * virusAvoidY);
        if (avoidMag > 0) {
            virusAvoidX /= avoidMag;
            virusAvoidY /= avoidMag;
            hasVirusThreat = true;
        }
    }

    // Find safe food (food that's not near obstacles)
    let safestFood = null;
    let safestFoodScore = -Infinity;
    let closestSafeFood = null;
    let closestSafeFoodDist = Infinity;

    if (foods && foods.length > 0) {
        for (let food of foods) {
            const fdx = food.x - myX;
            const fdy = food.y - myY;
            const foodDist = Math.sqrt(fdx * fdx + fdy * fdy);
            if (foodDist > 1000) continue; // Too far

            // Check if food is safe (not near viruses or threats)
            let isSafe = true;
            let minObstacleDist = Infinity;

            // Check distance to viruses (only if we're big enough to worry)
            if (viruses && myMass > 130) {
                for (let virus of viruses) {
                    const vdx = virus.x - food.x;
                    const vdy = virus.y - food.y;
                    const vDist = Math.sqrt(vdx * vdx + vdy * vdy);
                    if (vDist < minObstacleDist) minObstacleDist = vDist;
                    if (vDist < myRadius * 3) isSafe = false; // Food is too close to virus
                }
            }

            // Check distance to threats
            if (nearestThreat) {
                const tdx = nearestThreat.x - food.x;
                const tdy = nearestThreat.y - food.y;
                const tDist = Math.sqrt(tdx * tdx + tdy * tdy);
                if (tDist < minObstacleDist) minObstacleDist = tDist;
                if (tDist < nearestThreat.radius * 3) isSafe = false;
            }

            // Score: prefer close food that's far from obstacles
            const score = (isSafe ? 500 : 0) + minObstacleDist - foodDist * 0.3;
            if (score > safestFoodScore) {
                safestFoodScore = score;
                safestFood = { x: food.x, y: food.y };
            }

            // Track closest safe food
            if (isSafe && foodDist < closestSafeFoodDist) {
                closestSafeFoodDist = foodDist;
                closestSafeFood = { x: food.x, y: food.y };
            }
        }
    }

    // Track if bot is stuck (low movement over time)
    if (!global.botStuckCheck) {
        global.botStuckCheck = { lastX: myX, lastY: myY, stuckFrames: 0, lastUnstuck: 0 };
    }
    const stuckCheck = global.botStuckCheck;
    const moveDist = Math.sqrt((myX - stuckCheck.lastX) ** 2 + (myY - stuckCheck.lastY) ** 2);

    if (moveDist < myRadius * 0.1) {
        stuckCheck.stuckFrames++;
    } else {
        stuckCheck.stuckFrames = 0;
        stuckCheck.lastUnstuck = now;
    }
    stuckCheck.lastX = myX;
    stuckCheck.lastY = myY;

    const isStuck = stuckCheck.stuckFrames > 30; // Stuck for 0.5 seconds

    // Decision making
    let targetX = 0;
    let targetY = 0;
    let shouldSplit = false;
    let shouldBoost = false;

    const dangerRadius = myRadius * 6;

    // Priority 0: Unstuck behavior - if stuck, pick random direction and boost
    if (isStuck && now - stuckCheck.lastUnstuck > 1000) {
        const randomAngle = Math.random() * Math.PI * 2;
        targetX = Math.cos(randomAngle) * 500;
        targetY = Math.sin(randomAngle) * 500;
        shouldBoost = true;
        stuckCheck.stuckFrames = 0; // Reset
        stuckCheck.lastUnstuck = now;
    }
    // Priority 1: Avoid viruses when big (highest priority)
    else if (hasVirusThreat && nearestVirusDist < virusDangerRadius) {
        // Use combined avoidance direction
        targetX = virusAvoidX * 600;
        targetY = virusAvoidY * 600;

        // Blend with safe food if available and not stuck
        if (closestSafeFood && !isStuck) {
            const foodDx = closestSafeFood.x - myX;
            const foodDy = closestSafeFood.y - myY;
            const foodMag = Math.sqrt(foodDx * foodDx + foodDy * foodDy);
            if (foodMag > 0) {
                // Blend 70% escape, 30% food direction
                targetX = targetX * 0.7 + foodDx * 0.3;
                targetY = targetY * 0.7 + foodDy * 0.3;
            }
        }

        // Boost out if surrounded or very close
        if (closeVirusCount >= 2 || nearestVirusDist < myRadius * 1.8) {
            shouldBoost = true;
        }
    }
    // Priority 2: Run from threats that are close
    else if (nearestThreat && nearestThreatDist < dangerRadius) {
        // Run away!
        const dx = myX - nearestThreat.x;
        const dy = myY - nearestThreat.y;
        targetX = dx * 10;
        targetY = dy * 10;
        // Boost if very close
        if (nearestThreatDist < dangerRadius * 0.5) {
            shouldBoost = true;
        }
    }
    // Priority 3: Split-kill opportunity
    else if (bestSplitTarget && now - lastSplitTime > 3000 && player.cells.length < 4) {
        targetX = bestSplitTarget.x - myX;
        targetY = bestSplitTarget.y - myY;
        shouldSplit = true;
    }
    // Priority 4: Chase nearby prey
    else if (nearestPrey && nearestPreyDist < myRadius * 10) {
        targetX = nearestPrey.x - myX;
        targetY = nearestPrey.y - myY;
        // Boost to catch them if close
        if (nearestPreyDist < myRadius * 4 && myMass > 50) {
            shouldBoost = true;
        }
    }
    // Priority 5: Eat safe food (prefer food far from viruses)
    else if (closestSafeFood) {
        targetX = closestSafeFood.x - myX;
        targetY = closestSafeFood.y - myY;
    }
    // Priority 6: Any food if no safe option
    else if (nearestFood) {
        targetX = nearestFood.x - myX;
        targetY = nearestFood.y - myY;
    }

    // Add slight random variation to prevent oscillation (10% noise)
    if (targetX !== 0 || targetY !== 0) {
        const noise = 0.1;
        const randomAngle = (Math.random() - 0.5) * noise;
        const cos = Math.cos(randomAngle);
        const sin = Math.sin(randomAngle);
        const newX = targetX * cos - targetY * sin;
        const newY = targetX * sin + targetY * cos;
        targetX = newX;
        targetY = newY;
    }

    // Apply movement
    window.canvas.target.x = targetX;
    window.canvas.target.y = targetY;
    global.target = window.canvas.target;

    // Execute split
    if (shouldSplit && now - lastSplitTime > 3000) {
        socket.emit('2'); // Split
        lastSplitTime = now;
    }

    // Execute boost (right-click behavior)
    if (shouldBoost && now - lastBoostTime > 500 && myMass > 20) {
        socket.emit('boost', true);
        setTimeout(() => socket.emit('boost', false), 200);
        lastBoostTime = now;
    }

    // Use magnet if available and lots of food nearby
    if (!global.magnetCooldown && nearestFood && nearestFoodDist < 400) {
        var nearbyFoodCount = 0;
        if (foods) {
            for (var f of foods) {
                var fdx = f.x - myX;
                var fdy = f.y - myY;
                if (Math.sqrt(fdx * fdx + fdy * fdy) < 400) nearbyFoodCount++;
            }
        }
        if (nearbyFoodCount >= 15) {
            socket.emit('magnet');
        }
    }
}

// Run bot AI every frame (faster = more responsive)
setInterval(smartBotUpdate, 16); // ~60 FPS

function handleDisconnect() {
    socket.close();
    if (!global.kicked) { // We have a more specific error message 
        render.drawErrorMessage('Disconnected!', graph, global.screen);
    }
}

// socket stuff.
function setupSocket(socket) {
    // Handle ping.
    socket.on('pongcheck', function () {
        var latency = Date.now() - global.startPingTime;
        debug('Latency: ' + latency + 'ms');
        window.chat.addSystemLine('Ping: ' + latency + 'ms');
    });

    // Handle error.
    socket.on('connect_error', handleDisconnect);
    socket.on('disconnect', handleDisconnect);

    // Handle connection.
    socket.on('welcome', function (playerSettings, gameSizes) {
        player = playerSettings;
        player.name = global.playerName;
        player.screenWidth = global.screen.width;
        player.screenHeight = global.screen.height;
        player.target = window.canvas.target;
        global.player = player;
        window.chat.player = player;
        socket.emit('gotit', player);
        global.gameStart = true;
        window.chat.addSystemLine('Connected to the game!');
        window.chat.addSystemLine('Type <b>-help</b> for a list of commands.');
        if (global.mobile) {
            document.getElementById('gameAreaWrapper').removeChild(document.getElementById('chatbox'));
        }
        c.focus();
        global.game.width = gameSizes.width;
        global.game.height = gameSizes.height;
        resize();
    });

    socket.on('playerDied', (data) => {
        const player = isUnnamedCell(data.playerEatenName) ? 'An unnamed cell' : data.playerEatenName;
        //const killer = isUnnamedCell(data.playerWhoAtePlayerName) ? 'An unnamed cell' : data.playerWhoAtePlayerName;

        //window.chat.addSystemLine('{GAME} - <b>' + (player) + '</b> was eaten by <b>' + (killer) + '</b>');
        window.chat.addSystemLine('{GAME} - <b>' + (player) + '</b> was eaten');
    });

    socket.on('playerDisconnect', (data) => {
        window.chat.addSystemLine('{GAME} - <b>' + (isUnnamedCell(data.name) ? 'An unnamed cell' : data.name) + '</b> disconnected.');
    });

    socket.on('playerJoin', (data) => {
        window.chat.addSystemLine('{GAME} - <b>' + (isUnnamedCell(data.name) ? 'An unnamed cell' : data.name) + '</b> joined.');
    });

    socket.on('leaderboard', (data) => {
        leaderboard = data.leaderboard;
        var status = '<span class="title">Leaderboard</span>';
        for (var i = 0; i < leaderboard.length; i++) {
            status += '<br />';
            var name = leaderboard[i].name.length !== 0 ? leaderboard[i].name : 'An unnamed cell';
            var mass = leaderboard[i].mass ? leaderboard[i].mass.toLocaleString() : '0';
            var entry = (i + 1) + '. ' + name + ' - ' + mass;
            if (leaderboard[i].id == player.id) {
                status += '<span class="me">' + entry + '</span>';
            } else {
                status += entry;
            }
        }
        //status += '<br />Players: ' + data.players;
        document.getElementById('status').innerHTML = status;
    });

    socket.on('serverMSG', function (data) {
        window.chat.addSystemLine(data);
    });

    // Magnet mode state updates
    socket.on('magnetStart', function () {
        global.magnetActive = true;
        global.magnetCooldown = true;
        global.magnetCooldownStart = Date.now();
        global.magnetDuration = 3000; // 3 seconds active
        global.magnetTotalCooldown = 10000; // 10 seconds total cooldown
        updateAbilityUI();
    });

    socket.on('magnetEnd', function () {
        global.magnetActive = false;
        updateAbilityUI();
    });

    socket.on('magnetReady', function () {
        global.magnetCooldown = false;
        updateAbilityUI();
    });

    // Minimap data (all food/viruses on the map)
    socket.on('minimapData', function (data) {
        global.minimapFood = data.food;
        global.minimapViruses = data.viruses;
    });

    // Kill feed
    var killFeedItems = [];
    var maxKillFeedItems = 5;

    socket.on('killFeed', function (data) {
        // Add new kill to feed
        killFeedItems.unshift({
            killer: data.killer,
            victim: data.victim,
            killerHue: data.killerHue,
            victimHue: data.victimHue,
            time: Date.now()
        });

        // Limit feed size
        if (killFeedItems.length > maxKillFeedItems) {
            killFeedItems.pop();
        }

        // Update UI
        updateKillFeed();
    });

    function updateKillFeed() {
        var feedEl = document.getElementById('killFeed');
        if (!feedEl) return;

        var html = '';
        var now = Date.now();
        for (var i = 0; i < killFeedItems.length; i++) {
            var item = killFeedItems[i];
            var age = (now - item.time) / 1000;
            var opacity = Math.max(0, 1 - (age / 8)); // Fade out over 8 seconds

            if (opacity > 0) {
                html += '<div style="margin-bottom:4px;opacity:' + opacity + ';text-shadow:1px 1px 2px black;">' +
                    '<span style="color:hsl(' + item.killerHue + ',100%,60%);font-weight:bold;">' + item.killer + '</span>' +
                    ' <span style="color:#aaa;">ate</span> ' +
                    '<span style="color:hsl(' + item.victimHue + ',100%,60%);font-weight:bold;">' + item.victim + '</span>' +
                    '</div>';
            }
        }
        feedEl.innerHTML = html;
    }

    // Update kill feed fade every 100ms
    setInterval(function() {
        updateKillFeed();
        // Remove old items
        var now = Date.now();
        killFeedItems = killFeedItems.filter(function(item) {
            return (now - item.time) < 10000; // Keep for 10 seconds
        });
    }, 100);

    // Update ability UI
    function updateAbilityUI() {
        var magnetEl = document.getElementById('magnetAbility');
        if (!magnetEl) return;

        magnetEl.classList.remove('ready', 'active', 'cooldown');

        if (global.magnetActive) {
            magnetEl.classList.add('active');
        } else if (global.magnetCooldown) {
            magnetEl.classList.add('cooldown');
        } else {
            magnetEl.classList.add('ready');
        }
    }

    // Receive all players list for spectating
    socket.on('allPlayersList', function(allPlayers) {
        global.allPlayers = allPlayers;
    });

    // Update cooldown bar animation
    setInterval(function() {
        var magnetEl = document.getElementById('magnetAbility');
        var cooldownBar = magnetEl ? magnetEl.querySelector('.ability-cooldown') : null;
        if (!cooldownBar) return;

        if (global.magnetCooldown && global.magnetCooldownStart) {
            var elapsed = Date.now() - global.magnetCooldownStart;
            var progress = Math.min(elapsed / global.magnetTotalCooldown, 1);
            cooldownBar.style.transform = 'scaleX(' + progress + ')';
        } else {
            cooldownBar.style.transform = 'scaleX(1)';
        }
    }, 50);

    // Chat.
    socket.on('serverSendPlayerChat', function (data) {
        window.chat.addChatLine(data.sender, data.message, false);
    });

    // Interpolation data for smooth movement
    var interpolatedUsers = {};
    var interpolationSpeed = 0.25; // How fast to lerp toward target (0-1)

    // Handle movement.
    socket.on('serverTellPlayerMove', function (playerData, userData, foodsList, massList, virusList) {
        if (global.playerType == 'player') {
            player.x = playerData.x;
            player.y = playerData.y;
            player.hue = playerData.hue;
            player.massTotal = playerData.massTotal;
            player.cells = playerData.cells;
            // Update debug mass display
            var massDisplay = document.getElementById('massDisplay');
            if (massDisplay) massDisplay.textContent = 'Mass: ' + Math.round(playerData.massTotal);
        }
        else if (global.playerType == 'spectator') {
            // Update users for rendering (real-time visible players from server)
            users = userData;

            // Use allPlayers list for player selection (cycling), but get real position from users
            var allPlayersList = global.allPlayers && global.allPlayers.length > 0 ? global.allPlayers : users;

            if (allPlayersList && allPlayersList.length > 0) {
                // Make sure spectate index is valid
                global.spectateIndex = Math.max(0, Math.min(global.spectateIndex, allPlayersList.length - 1));
                var spectateTarget = allPlayersList[global.spectateIndex];

                // Find this player in the real-time users list (for updated position)
                var spectatedPlayer = null;
                if (users) {
                    for (var i = 0; i < users.length; i++) {
                        if (users[i].id === spectateTarget.id) {
                            spectatedPlayer = users[i];
                            break;
                        }
                    }
                }

                // Fallback to allPlayers data if player not in visible range
                if (!spectatedPlayer) {
                    spectatedPlayer = spectateTarget;
                }

                if (spectatedPlayer && spectatedPlayer.cells && spectatedPlayer.cells.length > 0) {
                    // Calculate average position of spectated player's cells
                    var xSum = 0, ySum = 0;
                    for (var i = 0; i < spectatedPlayer.cells.length; i++) {
                        xSum += spectatedPlayer.cells[i].x;
                        ySum += spectatedPlayer.cells[i].y;
                    }
                    var targetX = xSum / spectatedPlayer.cells.length;
                    var targetY = ySum / spectatedPlayer.cells.length;

                    // Smooth camera interpolation (lerp) - responsive for real-time following
                    if (!player.x || !player.y) {
                        player.x = targetX;
                        player.y = targetY;
                    } else {
                        var lerpSpeed = 0.3; // Higher = more responsive
                        player.x += (targetX - player.x) * lerpSpeed;
                        player.y += (targetY - player.y) * lerpSpeed;
                    }
                    player.hue = spectatedPlayer.hue;
                }
            }

            // Request updated player list periodically (for cycling list)
            if (!global.lastPlayerListRequest || Date.now() - global.lastPlayerListRequest > 1000) {
                socket.emit('requestAllPlayers');
                global.lastPlayerListRequest = Date.now();
            }
        }

        // Store target positions for interpolation
        for (var i = 0; i < userData.length; i++) {
            var user = userData[i];
            var id = user.id || user.name;
            if (!interpolatedUsers[id]) {
                interpolatedUsers[id] = { cells: [] };
            }
            // Store target positions
            interpolatedUsers[id].target = user;
        }

        users = userData;
        foods = foodsList;
        viruses = virusList;
        fireFood = massList;
    });

    // Interpolation loop - runs every frame for smooth movement
    setInterval(function() {
        if (!users) return;
        for (var i = 0; i < users.length; i++) {
            var user = users[i];
            var id = user.id || user.name;
            var interp = interpolatedUsers[id];

            if (interp && interp.target && user.name !== global.playerName) {
                // Interpolate each cell position
                for (var j = 0; j < user.cells.length; j++) {
                    var cell = user.cells[j];
                    var targetCell = interp.target.cells[j];
                    if (targetCell) {
                        // Smooth lerp toward target position
                        cell.x += (targetCell.x - cell.x) * interpolationSpeed;
                        cell.y += (targetCell.y - cell.y) * interpolationSpeed;
                        cell.radius += (targetCell.radius - cell.radius) * interpolationSpeed;
                    }
                }
            }
        }
    }, 16); // ~60 FPS

    // Death - switch to spectating the killer
    socket.on('RIP', function (killerData) {
        // Only handle if actually playing (not already spectating)
        if (global.playerType !== 'player') return;

        // Switch to spectator mode, following the killer
        global.playerType = 'spectator';
        global.gameStart = true; // Keep the game running
        global.killerName = killerData && killerData.visibleName ? killerData.visibleName : 'Unknown';
        global.spectateIndex = 0; // Index of player we're spectating
        global.allPlayers = []; // Full list of all players for cycling

        // Initialize player object for spectator (prevent crashes)
        if (!player.cells) {
            player.cells = [];
        }
        player.massTotal = 0;

        // Tell server we want to spectate
        socket.emit('startSpectating');

        // Request full player list
        socket.emit('requestAllPlayers');

        // Find killer in users list to start spectating them
        var killerPlayer = null;
        if (users) {
            for (var i = 0; i < users.length; i++) {
                if (users[i].name === global.killerName) {
                    global.spectateIndex = i;
                    killerPlayer = users[i];
                    break;
                }
            }
        }

        // Tell server who we're spectating initially
        if (killerPlayer) {
            socket.emit('spectatePlayer', killerPlayer.id);
        }

        // Show death message overlay (fades out)
        const deathMsg = document.createElement('div');
        deathMsg.id = 'deathMessage';
        deathMsg.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);color:white;font-size:32px;font-weight:bold;text-shadow:2px 2px 4px black;z-index:9999;pointer-events:none;transition:opacity 2s;';
        deathMsg.innerHTML = `You were eaten by <span style="color:#ff6b6b">${global.killerName}</span>!<br><span style="font-size:18px;opacity:0.8;">Spectating... LEFT/RIGHT to switch • ENTER to respawn</span>`;
        document.body.appendChild(deathMsg);

        // Fade out message
        setTimeout(() => { deathMsg.style.opacity = '0'; }, 3000);
        setTimeout(() => { deathMsg.remove(); }, 5000);

        // Listen for spectator controls
        const spectatorHandler = function(e) {
            if (e.key === 'Enter') {
                document.removeEventListener('keydown', spectatorHandler);
                // Go back to start menu
                global.gameStart = false;
                global.playerType = 'player';
                document.getElementById('gameAreaWrapper').style.opacity = 0;
                document.getElementById('startMenuWrapper').style.maxHeight = '1000px';
                if (global.animLoopHandle) {
                    window.cancelAnimationFrame(global.animLoopHandle);
                    global.animLoopHandle = undefined;
                }
            }
            else if (e.key === 'ArrowLeft') {
                // Spectate previous player
                var playerList = global.allPlayers && global.allPlayers.length > 0 ? global.allPlayers : users;
                if (playerList && playerList.length > 0) {
                    global.spectateIndex = (global.spectateIndex - 1 + playerList.length) % playerList.length;
                    // Tell server who we're spectating now
                    socket.emit('spectatePlayer', playerList[global.spectateIndex].id);
                }
            }
            else if (e.key === 'ArrowRight') {
                // Spectate next player
                var playerList = global.allPlayers && global.allPlayers.length > 0 ? global.allPlayers : users;
                if (playerList && playerList.length > 0) {
                    global.spectateIndex = (global.spectateIndex + 1) % playerList.length;
                    // Tell server who we're spectating now
                    socket.emit('spectatePlayer', playerList[global.spectateIndex].id);
                }
            }
        };
        document.addEventListener('keydown', spectatorHandler);
    });

    socket.on('kick', function (reason) {
        global.gameStart = false;
        global.kicked = true;
        if (reason !== '') {
            render.drawErrorMessage('You were kicked for: ' + reason, graph, global.screen);
        }
        else {
            render.drawErrorMessage('You were kicked!', graph, global.screen);
        }
        socket.close();
    });
}

const isUnnamedCell = (name) => name.length < 1;

const getPosition = (entity, player, screen) => {
    return {
        x: entity.x - player.x + screen.width / 2,
        y: entity.y - player.y + screen.height / 2
    }
}

window.requestAnimFrame = (function () {
    return window.requestAnimationFrame ||
        window.webkitRequestAnimationFrame ||
        window.mozRequestAnimationFrame ||
        window.msRequestAnimationFrame ||
        function (callback) {
            window.setTimeout(callback, 1000 / 60);
        };
})();

window.cancelAnimFrame = (function (handle) {
    return window.cancelAnimationFrame ||
        window.mozCancelAnimationFrame;
})();

function animloop() {
    global.animLoopHandle = window.requestAnimFrame(animloop);
    gameLoop();
}

function gameLoop() {
    if (global.gameStart) {
        // Safety check - ensure player object exists
        if (!player) return;

        graph.fillStyle = global.backgroundColor;
        graph.fillRect(0, 0, global.screen.width, global.screen.height);

        // Update food blob animation time
        render.updateFoodTime();

        render.drawGrid(global, player, global.screen, graph);

        if (foods) {
            foods.forEach(food => {
                let position = getPosition(food, player, global.screen);
                render.drawFood(position, food, graph);
            });
        }
        if (fireFood) {
            fireFood.forEach(fireFood => {
                let position = getPosition(fireFood, player, global.screen);
                render.drawFireFood(position, fireFood, playerConfig, graph);
            });
        }

        // Build cells list first (needed for virus collision)
        var cellsToDraw = [];
        if (users) {
            for (var i = 0; i < users.length; i++) {
                let color = 'hsl(' + users[i].hue + ', 100%, 50%)';
                let borderColor = 'hsl(' + users[i].hue + ', 100%, 45%)';
                if (users[i].cells && users[i].cells.length > 0) {
                    for (var j = 0; j < users[i].cells.length; j++) {
                        cellsToDraw.push({
                            color: color,
                            borderColor: borderColor,
                            mass: users[i].cells[j].mass,
                            name: users[i].name,
                            cellIndex: j,  // Index for split cells
                            radius: users[i].cells[j].radius,
                            x: users[i].cells[j].x - player.x + global.screen.width / 2,
                            y: users[i].cells[j].y - player.y + global.screen.height / 2,
                            worldX: users[i].cells[j].x,  // World coordinates for trail
                            worldY: users[i].cells[j].y
                        });
                    }
                }
            }
        }
        cellsToDraw.sort(function (obj1, obj2) {
            return obj1.mass - obj2.mass;
        });

        // Draw food eating animations (shrinking food moving to cell)
        render.drawFoodAnimations(graph);

        let borders = { // Position of the borders on the screen
            left: global.screen.width / 2 - player.x,
            right: global.screen.width / 2 + global.game.width - player.x,
            top: global.screen.height / 2 - player.y,
            bottom: global.screen.height / 2 + global.game.height - player.y
        }
        if (global.borderDraw) {
            render.drawBorder(borders, graph);
        }

        // Update food eating animations (detect eaten food, trigger gulp effects)
        const foodGetPosition = (food) => getPosition(food, player, global.screen);
        render.updateFoodAnimations(foods, cellsToDraw, foodGetPosition);

        // Collect nearby objects for soft body collision (viruses + food with screen positions)
        var nearbyObjects = [];
        if (viruses) {
            nearbyObjects = viruses.map(virus => ({
                x: virus.x - player.x + global.screen.width / 2,
                y: virus.y - player.y + global.screen.height / 2,
                radius: virus.radius
            }));
        }

        // Add food to collision objects
        if (foods) {
            foods.forEach(food => {
                nearbyObjects.push({
                    x: food.x - player.x + global.screen.width / 2,
                    y: food.y - player.y + global.screen.height / 2,
                    radius: food.radius
                });
            });
        }

        // Draw player cells first (underneath)
        render.drawCells(cellsToDraw, playerConfig, global.toggleMassState, borders, graph, nearbyObjects, global.playerName);

        // Draw viruses on top (player goes underneath like a bush)
        if (viruses) {
            viruses.forEach(virus => {
                let position = getPosition(virus, player, global.screen);
                render.drawVirus(position, virus, graph, cellsToDraw);
            });
        }

        // Draw minimap
        drawMinimap();

        // Draw spectator UI if in spectator mode
        if (global.playerType === 'spectator') {
            var playerList = global.allPlayers && global.allPlayers.length > 0 ? global.allPlayers : users;
            if (playerList && playerList.length > 0) {
                // Make sure index is valid
                global.spectateIndex = Math.max(0, Math.min(global.spectateIndex, playerList.length - 1));
                var spectatedPlayer = playerList[global.spectateIndex];

                if (spectatedPlayer) {
                    var spectatorText = 'Spectating: ' + (spectatedPlayer.name || 'Unnamed') + ' (' + (global.spectateIndex + 1) + '/' + playerList.length + ')';
                    graph.fillStyle = 'rgba(0, 0, 0, 0.6)';
                    graph.fillRect(global.screen.width / 2 - 150, 20, 300, 40);
                    graph.fillStyle = '#ffffff';
                    graph.font = 'bold 16px sans-serif';
                    graph.textAlign = 'center';
                    graph.fillText(spectatorText, global.screen.width / 2, 45);
                    graph.font = '12px sans-serif';
                    graph.fillStyle = '#aaaaaa';
                    graph.fillText('← → to switch players • ENTER to respawn', global.screen.width / 2, 65);
                }
            }
        }

        socket.emit('0', window.canvas.target); // playerSendTarget "Heartbeat".
    }
}

// Minimap rendering
function drawMinimap() {
    var minimapEl = document.getElementById('minimap');
    if (!minimapEl) return;

    var canvas = minimapEl.querySelector('canvas');
    if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.width = 150;
        canvas.height = 150;
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        minimapEl.appendChild(canvas);
    }

    var ctx = canvas.getContext('2d');
    var mapWidth = global.game.width || 5000;
    var mapHeight = global.game.height || 5000;
    var scale = canvas.width / mapWidth;

    // Clear
    ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Draw border
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 1;
    ctx.strokeRect(0, 0, canvas.width, canvas.height);

    // Draw ALL food on the map as tiny dots (using minimapFood from server)
    var allFood = global.minimapFood || foods;
    if (allFood) {
        ctx.fillStyle = 'rgba(200, 200, 200, 0.5)';
        allFood.forEach(function(food) {
            var x = food.x * scale;
            var y = food.y * scale;
            ctx.fillRect(x - 0.5, y - 0.5, 1, 1); // 1px dot
        });
    }

    // Draw ALL viruses on the map as small green dots (using minimapViruses from server)
    var allViruses = global.minimapViruses || viruses;
    if (allViruses) {
        ctx.fillStyle = '#33ff33';
        allViruses.forEach(function(virus) {
            var x = virus.x * scale;
            var y = virus.y * scale;
            ctx.beginPath();
            ctx.arc(x, y, 2, 0, Math.PI * 2);
            ctx.fill();
        });
    }

    // Draw other players as squares
    if (users) {
        users.forEach(function(user) {
            if (user.name === global.playerName) return; // Skip self
            if (!user.cells || user.cells.length === 0) return;

            // Use player's hue for color
            ctx.fillStyle = 'hsl(' + user.hue + ', 100%, 50%)';

            user.cells.forEach(function(cell) {
                var x = cell.x * scale;
                var y = cell.y * scale;
                var size = Math.max(3, cell.radius * scale * 0.6);
                ctx.fillRect(x - size / 2, y - size / 2, size, size); // Square
            });
        });
    }

    // Draw self (player) - bright cyan circle with outline
    if (player && player.cells) {
        ctx.fillStyle = '#00ffff';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;

        player.cells.forEach(function(cell) {
            var x = cell.x * scale;
            var y = cell.y * scale;
            var r = Math.max(4, cell.radius * scale * 0.6);
            ctx.beginPath();
            ctx.arc(x, y, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
        });
    }
}

window.addEventListener('resize', resize);

function resize() {
    if (!socket) return;

    player.screenWidth = c.width = global.screen.width = global.playerType == 'player' ? window.innerWidth : global.game.width;
    player.screenHeight = c.height = global.screen.height = global.playerType == 'player' ? window.innerHeight : global.game.height;

    if (global.playerType == 'spectator') {
        player.x = global.game.width / 2;
        player.y = global.game.height / 2;
    }

    socket.emit('windowResized', { screenWidth: global.screen.width, screenHeight: global.screen.height });
}
