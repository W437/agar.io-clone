const FULL_ANGLE = 2 * Math.PI;
const { SoftBodyManager, FoodAnimationManager, BlobWorldManager } = require('./softbody');
const global = require('./global');

// Global soft body manager for all cells (original spring-based system)
const softBodyManager = new SoftBodyManager();

// BlobWorld-style manager (joint/strain-based system)
const blobWorldManager = new BlobWorldManager();

// Toggle: true = use new BlobWorld system, false = use original SoftBody system
let useBlobWorldSystem = true;

// Food eating animation manager
const foodAnimationManager = new FoodAnimationManager();

// Profile image for player cells
const profileImage = new Image();
profileImage.src = 'img/profile2.png';
let profileImageLoaded = false;
profileImage.onload = () => { profileImageLoaded = true; };

// Trail system for player cells
const trailHistory = new Map(); // cellId -> array of {x, y, radius}
const TRAIL_LENGTH = 20; // Number of trail segments
const TRAIL_SPACING = 3; // Frames between trail points

// Soft body manager for viruses (bush-like deformation)
const virusSoftBodies = new Map();

class VirusSoftBody {
    constructor(pointCount = 20) {
        this.pointCount = pointCount;
        this.points = [];
        this.baseRadius = 0;
        this.centerX = 0;
        this.centerY = 0;

        // Bush-like physics - more springy and jiggly than player cells
        this.springStiffness = 0.15;  // Softer spring for more wobble
        this.damping = 0.9;           // Less damping = more bounce
        this.collisionStrength = 0.5; // How much collision pushes points

        for (let i = 0; i < pointCount; i++) {
            this.points.push({
                offsetX: 0,
                offsetY: 0,
                velocityX: 0,
                velocityY: 0
            });
        }
    }

    update(x, y, radius, nearbyCells = []) {
        this.centerX = x;
        this.centerY = y;
        this.baseRadius = radius;

        for (let i = 0; i < this.pointCount; i++) {
            const point = this.points[i];
            const angle = (i / this.pointCount) * FULL_ANGLE;

            // Ideal position on spiky circle
            const spikeOffset = (i % 2 === 0) ? 0 : radius * 0.15; // Alternating spikes
            const idealRadius = radius + spikeOffset;
            const idealX = x + Math.cos(angle) * idealRadius;
            const idealY = y + Math.sin(angle) * idealRadius;

            const actualX = idealX + point.offsetX;
            const actualY = idealY + point.offsetY;

            // Spring force back to rest
            let forceX = -point.offsetX * this.springStiffness;
            let forceY = -point.offsetY * this.springStiffness;

            // Collision with nearby cells - push points away
            for (const cell of nearbyCells) {
                const dx = actualX - cell.x;
                const dy = actualY - cell.y;
                const dist = Math.sqrt(dx * dx + dy * dy);

                if (dist < cell.radius && dist > 0) {
                    // Point is inside a cell - push it outward
                    const penetration = cell.radius - dist;
                    forceX += (dx / dist) * penetration * this.collisionStrength;
                    forceY += (dy / dist) * penetration * this.collisionStrength;
                }
            }

            // Apply forces
            point.velocityX += forceX;
            point.velocityY += forceY;
            point.velocityX *= this.damping;
            point.velocityY *= this.damping;

            point.offsetX += point.velocityX;
            point.offsetY += point.velocityY;

            // Clamp max deformation
            const maxOffset = radius * 0.4;
            const currentOffset = Math.sqrt(point.offsetX ** 2 + point.offsetY ** 2);
            if (currentOffset > maxOffset) {
                const scale = maxOffset / currentOffset;
                point.offsetX *= scale;
                point.offsetY *= scale;
            }
        }
    }

    getPoints() {
        const result = [];
        for (let i = 0; i < this.pointCount; i++) {
            const point = this.points[i];
            const angle = (i / this.pointCount) * FULL_ANGLE;
            const spikeOffset = (i % 2 === 0) ? 0 : this.baseRadius * 0.15;
            const idealRadius = this.baseRadius + spikeOffset;

            result.push({
                x: this.centerX + Math.cos(angle) * idealRadius + point.offsetX,
                y: this.centerY + Math.sin(angle) * idealRadius + point.offsetY
            });
        }
        return result;
    }
}

const getVirusSoftBody = (virusId) => {
    if (!virusSoftBodies.has(virusId)) {
        virusSoftBodies.set(virusId, new VirusSoftBody());
    }
    return virusSoftBodies.get(virusId);
};

const drawRoundObject = (position, radius, graph) => {
    graph.beginPath();
    graph.arc(position.x, position.y, radius, 0, FULL_ANGLE);
    graph.closePath();
    graph.fill();
    graph.stroke();
}

/**
 * Draw a soft body blob using smooth curves
 * @param {Array} points - Array of {x, y} points from SoftBody
 * @param {object} graph - Canvas 2D context
 */
const drawSoftBody = (points, graph) => {
    if (points.length < 3) return;

    graph.beginPath();

    // Use quadratic curves for smooth blob shape
    // Start from the midpoint between last and first point
    const startX = (points[points.length - 1].x + points[0].x) / 2;
    const startY = (points[points.length - 1].y + points[0].y) / 2;
    graph.moveTo(startX, startY);

    for (let i = 0; i < points.length; i++) {
        const current = points[i];
        const next = points[(i + 1) % points.length];

        // Control point is the current point
        // End point is midpoint between current and next
        const endX = (current.x + next.x) / 2;
        const endY = (current.y + next.y) / 2;

        graph.quadraticCurveTo(current.x, current.y, endX, endY);
    }

    graph.closePath();
    graph.fill();
    graph.stroke();
}

// Time for food wobble animation
let foodAnimTime = 0;

const drawFood = (position, food, graph) => {
    graph.fillStyle = 'hsl(' + food.hue + ', 100%, 50%)';
    graph.strokeStyle = 'hsl(' + food.hue + ', 100%, 45%)';
    graph.lineWidth = 0;

    // Draw food as animated blob
    const pointCount = 8;
    const radius = food.radius;
    // Use food position as seed for unique wobble per food
    const seed = (food.x * 7 + food.y * 13) % 1000;
    const time = foodAnimTime + seed;

    graph.beginPath();
    for (let i = 0; i < pointCount; i++) {
        const angle = (i / pointCount) * FULL_ANGLE;
        // Wobble offset based on time and point index
        const wobble = Math.sin(time * 0.05 + i * 1.3) * radius * 0.15;
        const r = radius + wobble;
        const x = position.x + Math.cos(angle) * r;
        const y = position.y + Math.sin(angle) * r;

        if (i === 0) {
            graph.moveTo(x, y);
        } else {
            // Smooth curve to next point
            const prevAngle = ((i - 1) / pointCount) * FULL_ANGLE;
            const prevWobble = Math.sin(time * 0.05 + (i - 1) * 1.3) * radius * 0.15;
            const prevR = radius + prevWobble;
            const prevX = position.x + Math.cos(prevAngle) * prevR;
            const prevY = position.y + Math.sin(prevAngle) * prevR;
            const cpX = (prevX + x) / 2;
            const cpY = (prevY + y) / 2;
            graph.quadraticCurveTo(prevX, prevY, cpX, cpY);
        }
    }
    graph.closePath();
    graph.fill();

    // Debug: draw food collision radius
    if (DEBUG_SHOW_COLLISION) {
        graph.beginPath();
        graph.arc(position.x, position.y, food.radius, 0, FULL_ANGLE);
        graph.closePath();
        graph.strokeStyle = 'rgba(255, 255, 0, 0.5)';
        graph.lineWidth = 1;
        graph.stroke();
    }
};

// Call this each frame to update food animation
const updateFoodTime = () => {
    foodAnimTime++;
};

// Debug: show collision areas
const DEBUG_SHOW_COLLISION = true;

const drawVirus = (position, virus, graph, nearbyCells = []) => {
    graph.strokeStyle = virus.stroke;
    graph.fillStyle = virus.fill;
    graph.lineWidth = virus.strokeWidth;

    // Get or create soft body for this virus
    const virusId = `${virus.x}_${virus.y}`;
    const softBody = getVirusSoftBody(virusId);

    // Update soft body physics with nearby cells
    softBody.update(position.x, position.y, virus.radius, nearbyCells);

    // Get deformed points
    const points = softBody.getPoints();

    // Draw using smooth curves like the player blob
    graph.beginPath();
    const startX = (points[points.length - 1].x + points[0].x) / 2;
    const startY = (points[points.length - 1].y + points[0].y) / 2;
    graph.moveTo(startX, startY);

    for (let i = 0; i < points.length; i++) {
        const current = points[i];
        const next = points[(i + 1) % points.length];
        const endX = (current.x + next.x) / 2;
        const endY = (current.y + next.y) / 2;
        graph.quadraticCurveTo(current.x, current.y, endX, endY);
    }

    graph.closePath();
    graph.stroke();
    graph.fill();

    // Debug: draw collision radius
    if (DEBUG_SHOW_COLLISION) {
        graph.beginPath();
        graph.arc(position.x, position.y, virus.radius, 0, FULL_ANGLE);
        graph.closePath();
        graph.strokeStyle = 'rgba(255, 0, 0, 0.5)';
        graph.lineWidth = 2;
        graph.stroke();
    }
};

const drawFireFood = (position, mass, playerConfig, graph) => {
    graph.strokeStyle = 'hsl(' + mass.hue + ', 100%, 45%)';
    graph.fillStyle = 'hsl(' + mass.hue + ', 100%, 50%)';
    graph.lineWidth = playerConfig.border + 2;
    drawRoundObject(position, mass.radius - 1, graph);
};

const valueInRange = (min, max, value) => Math.min(max, Math.max(min, value))

const circlePoint = (origo, radius, theta) => ({
    x: origo.x + radius * Math.cos(theta),
    y: origo.y + radius * Math.sin(theta)
});

const cellTouchingBorders = (cell, borders) =>
    cell.x - cell.radius <= borders.left ||
    cell.x + cell.radius >= borders.right ||
    cell.y - cell.radius <= borders.top ||
    cell.y + cell.radius >= borders.bottom

const regulatePoint = (point, borders) => ({
    x: valueInRange(borders.left, borders.right, point.x),
    y: valueInRange(borders.top, borders.bottom, point.y)
});

const drawCellWithLines = (cell, borders, graph) => {
    let pointCount = 30 + ~~(cell.mass / 5);
    let points = [];
    for (let theta = 0; theta < FULL_ANGLE; theta += FULL_ANGLE / pointCount) {
        let point = circlePoint(cell, cell.radius, theta);
        points.push(regulatePoint(point, borders));
    }
    graph.beginPath();
    graph.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
        graph.lineTo(points[i].x, points[i].y);
    }
    graph.closePath();
    graph.fill();
    graph.stroke();
}

// Frame counter for trail spacing
let trailFrame = 0;

const drawCells = (cells, playerConfig, toggleMassState, borders, graph, nearbyObjects = [], currentPlayerName = '') => {
    // Track active cell IDs for cleanup
    const activeCellIds = new Set();
    trailFrame++;

    // Find the largest cell of the current player (for single glow effect)
    let largestPlayerCell = null;
    for (let cell of cells) {
        if (cell.name === currentPlayerName) {
            if (!largestPlayerCell || cell.radius > largestPlayerCell.radius) {
                largestPlayerCell = cell;
            }
        }
    }

    for (let cell of cells) {
        // Create a unique ID for this cell (name + index for split cells, no radius to persist across eating)
        const cellId = `${cell.name}_${cell.cellIndex || 0}`;
        activeCellIds.add(cellId);

        // Find sibling cells (same player, different cell) for merge deformation
        const siblingCells = cells.filter(c =>
            c.name === cell.name &&
            c.cellIndex !== cell.cellIndex
        ).map(c => ({ x: c.x, y: c.y, radius: c.radius }));

        // Get the soft body based on which system is active
        let softBody;
        if (useBlobWorldSystem) {
            // Use new BlobWorld joint/strain system
            softBody = blobWorldManager.getBody(cellId);
        } else {
            // Use original spring-based system
            softBody = softBodyManager.getBody(cellId);
        }

        // Update soft body physics with nearby objects and sibling cells for merge effect
        softBody.update(cell.x, cell.y, cell.radius, borders, nearbyObjects, siblingCells);

        // Update trail history for current player's cells
        const isCurrentPlayer = cell.name === currentPlayerName;
        if (isCurrentPlayer && cell.worldX !== undefined) {
            if (!trailHistory.has(cellId)) {
                trailHistory.set(cellId, []);
            }
            const trail = trailHistory.get(cellId);

            // Add new trail point in world coordinates
            if (trailFrame % TRAIL_SPACING === 0) {
                trail.unshift({
                    worldX: cell.worldX,
                    worldY: cell.worldY,
                    radius: cell.radius
                });
                if (trail.length > TRAIL_LENGTH) {
                    trail.pop();
                }
            }

            // Draw trail (convert world coords to screen coords)
            if (trail.length > 1) {
                const hueMatch = cell.color.match(/hsl\((\d+)/);
                const hue = hueMatch ? parseInt(hueMatch[1]) : 180;

                // Calculate screen offset (difference between world and screen position)
                const offsetX = cell.x - cell.worldX;
                const offsetY = cell.y - cell.worldY;

                for (let i = trail.length - 1; i >= 0; i--) {
                    const t = trail[i];
                    const progress = 1 - (i / trail.length);
                    const alpha = progress * 0.5;
                    const scale = 0.15 + progress * 0.6;

                    // Convert world position to screen position
                    const screenX = t.worldX + offsetX;
                    const screenY = t.worldY + offsetY;
                    const trailRadius = t.radius * scale;

                    // Glowing circle
                    const gradient = graph.createRadialGradient(
                        screenX, screenY, 0,
                        screenX, screenY, trailRadius * 2
                    );
                    gradient.addColorStop(0, `hsla(${hue}, 100%, 70%, ${alpha})`);
                    gradient.addColorStop(0.5, `hsla(${hue}, 100%, 55%, ${alpha * 0.5})`);
                    gradient.addColorStop(1, `hsla(${hue}, 100%, 45%, 0)`);

                    graph.fillStyle = gradient;
                    graph.beginPath();
                    graph.arc(screenX, screenY, trailRadius * 2, 0, FULL_ANGLE);
                    graph.fill();
                }
            }
        }

        // Draw magnet effect (pulsing aura) - only on largest cell for performance
        const isLargestCell = largestPlayerCell && cell === largestPlayerCell;
        if (isCurrentPlayer && isLargestCell && global.magnetActive) {
            const pulse = Math.sin(Date.now() * 0.01) * 0.2 + 0.8; // 0.6 to 1.0
            const magnetRadius = cell.radius * 2.5;

            // Outer glow
            const gradient = graph.createRadialGradient(
                cell.x, cell.y, cell.radius,
                cell.x, cell.y, magnetRadius
            );
            gradient.addColorStop(0, `rgba(100, 200, 255, ${0.3 * pulse})`);
            gradient.addColorStop(0.5, `rgba(50, 150, 255, ${0.15 * pulse})`);
            gradient.addColorStop(1, 'rgba(0, 100, 255, 0)');

            graph.fillStyle = gradient;
            graph.beginPath();
            graph.arc(cell.x, cell.y, magnetRadius, 0, FULL_ANGLE);
            graph.fill();

            // Inner ring
            graph.strokeStyle = `rgba(100, 200, 255, ${0.6 * pulse})`;
            graph.lineWidth = 3;
            graph.beginPath();
            graph.arc(cell.x, cell.y, cell.radius * 1.3, 0, FULL_ANGLE);
            graph.stroke();
        }

        // Draw the cell itself
        graph.fillStyle = cell.color;
        graph.strokeStyle = cell.borderColor;
        graph.lineWidth = 6;

        // Get deformed points and draw
        const points = softBody.getPoints();
        drawSoftBody(points, graph);

        // Debug: draw player collision radius
        if (DEBUG_SHOW_COLLISION) {
            graph.beginPath();
            graph.arc(cell.x, cell.y, cell.radius, 0, FULL_ANGLE);
            graph.closePath();
            graph.strokeStyle = 'rgba(0, 255, 255, 0.6)';
            graph.lineWidth = 2;
            graph.stroke();
        }

        // Draw profile image for current player's cells (clipped to blob shape)
        if (isCurrentPlayer && profileImageLoaded) {
            graph.save();

            // Clip to the deformed blob shape (scaled down slightly)
            const clipScale = 0.85;
            const clipPoints = points.map(p => ({
                x: cell.x + (p.x - cell.x) * clipScale,
                y: cell.y + (p.y - cell.y) * clipScale
            }));

            graph.beginPath();
            if (clipPoints.length >= 3) {
                // Use quadratic curves for smooth clip path (same as drawSoftBody)
                const startX = (clipPoints[clipPoints.length - 1].x + clipPoints[0].x) / 2;
                const startY = (clipPoints[clipPoints.length - 1].y + clipPoints[0].y) / 2;
                graph.moveTo(startX, startY);

                for (let i = 0; i < clipPoints.length; i++) {
                    const current = clipPoints[i];
                    const next = clipPoints[(i + 1) % clipPoints.length];
                    const endX = (current.x + next.x) / 2;
                    const endY = (current.y + next.y) / 2;
                    graph.quadraticCurveTo(current.x, current.y, endX, endY);
                }
            }
            graph.closePath();
            graph.clip();

            // Draw image centered and scaled to fit
            const imgSize = cell.radius * 1.7;
            graph.drawImage(
                profileImage,
                cell.x - imgSize / 2,
                cell.y - imgSize / 2,
                imgSize,
                imgSize
            );

            graph.restore();
        }

        // Draw the name of the player
        let fontSize = Math.max(cell.radius / 3, 12);
        graph.lineWidth = playerConfig.textBorderSize;
        graph.fillStyle = playerConfig.textColor;
        graph.strokeStyle = playerConfig.textBorder;
        graph.miterLimit = 1;
        graph.lineJoin = 'round';
        graph.textAlign = 'center';
        graph.textBaseline = 'middle';
        graph.font = 'bold ' + fontSize + 'px sans-serif';
        graph.strokeText(cell.name, cell.x, cell.y);
        graph.fillText(cell.name, cell.x, cell.y);

        // Draw the mass (if enabled)
        if (toggleMassState === 1) {
            graph.font = 'bold ' + Math.max(fontSize / 3 * 2, 10) + 'px sans-serif';
            if (cell.name.length === 0) fontSize = 0;
            graph.strokeText(Math.round(cell.mass), cell.x, cell.y + fontSize);
            graph.fillText(Math.round(cell.mass), cell.x, cell.y + fontSize);
        }
    }

    // Cleanup soft bodies and trails for cells that no longer exist
    softBodyManager.cleanup(activeCellIds);
    blobWorldManager.cleanup(activeCellIds);
    for (const cellId of trailHistory.keys()) {
        if (!activeCellIds.has(cellId)) {
            trailHistory.delete(cellId);
        }
    }
};

/**
 * Toggle between blob rendering systems
 * @param {boolean} useNewSystem - true for BlobWorld, false for original SoftBody
 */
const setBlobSystem = (useNewSystem) => {
    useBlobWorldSystem = useNewSystem;
    // Clear the unused manager to free memory
    if (useNewSystem) {
        softBodyManager.clear();
    } else {
        blobWorldManager.clear();
    }
};

/**
 * Get the current blob system state
 * @returns {boolean} - true if using BlobWorld system
 */
const getBlobSystem = () => useBlobWorldSystem;

const drawGrid = (global, player, screen, graph) => {
    graph.lineWidth = 1;
    graph.strokeStyle = global.lineColor;
    graph.globalAlpha = 0.15;
    graph.beginPath();

    for (let x = -player.x; x < screen.width; x += screen.height / 18) {
        graph.moveTo(x, 0);
        graph.lineTo(x, screen.height);
    }

    for (let y = -player.y; y < screen.height; y += screen.height / 18) {
        graph.moveTo(0, y);
        graph.lineTo(screen.width, y);
    }

    graph.stroke();
    graph.globalAlpha = 1;
};

const drawBorder = (borders, graph) => {
    graph.lineWidth = 1;
    graph.strokeStyle = '#000000'
    graph.beginPath()
    graph.moveTo(borders.left, borders.top);
    graph.lineTo(borders.right, borders.top);
    graph.lineTo(borders.right, borders.bottom);
    graph.lineTo(borders.left, borders.bottom);
    graph.closePath()
    graph.stroke();
};

const drawErrorMessage = (message, graph, screen) => {
    graph.fillStyle = '#333333';
    graph.fillRect(0, 0, screen.width, screen.height);
    graph.textAlign = 'center';
    graph.fillStyle = '#FFFFFF';
    graph.font = 'bold 30px sans-serif';
    graph.fillText(message, screen.width / 2, screen.height / 2);
}

/**
 * Update food animations - detect eaten food and create animations
 * @param {Array} foods - Current food list from server
 * @param {Array} cells - Player cells (screen coordinates)
 * @param {function} getPosition - Function to convert world to screen coords
 */
const updateFoodAnimations = (foods, cells, getPosition) => {
    foodAnimationManager.update(foods, cells, getPosition, softBodyManager);
};

/**
 * Draw food eating animations
 * @param {object} graph - Canvas 2D context
 */
const drawFoodAnimations = (graph) => {
    foodAnimationManager.draw(graph);
};

module.exports = {
    drawFood,
    drawVirus,
    drawFireFood,
    drawCells,
    drawErrorMessage,
    drawGrid,
    drawBorder,
    updateFoodAnimations,
    drawFoodAnimations,
    updateFoodTime,
    // Blob system controls
    setBlobSystem,
    getBlobSystem
};