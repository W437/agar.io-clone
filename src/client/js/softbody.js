/**
 * SoftBody - Creates a deformable blob effect for cells
 * Uses spring physics to simulate a jelly-like blob that squishes on collision
 */

const FULL_ANGLE = 2 * Math.PI;

class SoftBody {
    constructor(pointCount = 32) {
        this.pointCount = pointCount;
        this.points = [];
        this.baseRadius = 0;
        this.centerX = 0;
        this.centerY = 0;

        // Physics parameters - subtle, smooth blob movement
        this.springStiffness = 0.03;  // Very gentle spring for smooth return
        this.damping = 0.94;          // High damping = less jitter, smoother
        this.wallPushStrength = 0.015; // Very subtle wall response
        this.velocityStretch = 0.03;  // Minimal stretch when moving
        this.spikeAmount = 0.08;      // Subtle spikes (0 = none, 0.2 = big spikes)

        // Previous position for velocity calculation
        this.prevX = null;
        this.prevY = null;
        this.initFrames = 0;  // Count frames to settle before physics kicks in

        // Smooth radius tweening for merge effect
        this.displayRadius = 0;       // The radius we actually render
        this.targetRadius = 0;        // The radius we're tweening toward
        this.radiusTweenSpeed = 0.15; // How fast radius changes (0-1)

        // Merge attraction - cells being pulled toward each other
        this.mergeTargetX = null;
        this.mergeTargetY = null;
        this.mergeStrength = 0;

        // Initialize points
        for (let i = 0; i < pointCount; i++) {
            this.points.push({
                offsetX: 0,      // Offset from ideal circle position
                offsetY: 0,
                velocityX: 0,
                velocityY: 0
            });
        }
    }

    /**
     * Update the soft body physics
     * @param {number} x - Center X position
     * @param {number} y - Center Y position
     * @param {number} radius - Base radius of the cell
     * @param {object} borders - Map borders {left, right, top, bottom}
     * @param {Array} nearbyObjects - Optional array of nearby objects to collide with
     */
    update(x, y, radius, borders, nearbyObjects = [], siblingCells = []) {
        // Wait a few frames before enabling physics so blob starts still
        if (this.initFrames < 30) {
            this.prevX = x;
            this.prevY = y;
            this.centerX = x;
            this.centerY = y;
            this.baseRadius = radius;
            this.displayRadius = radius;
            this.targetRadius = radius;
            this.initFrames++;
            return; // Skip physics during init period
        }

        // Calculate velocity from position change
        const velX = x - this.prevX;
        const velY = y - this.prevY;

        this.centerX = x;
        this.centerY = y;
        this.prevX = x;
        this.prevY = y;

        // Smooth radius tweening (for merge growth effect)
        this.targetRadius = radius;
        if (this.displayRadius === 0) {
            this.displayRadius = radius;
        } else {
            // Tween toward target radius
            this.displayRadius += (this.targetRadius - this.displayRadius) * this.radiusTweenSpeed;
        }
        this.baseRadius = this.displayRadius;

        const speed = Math.sqrt(velX * velX + velY * velY);
        const velAngle = Math.atan2(velY, velX);

        for (let i = 0; i < this.pointCount; i++) {
            const point = this.points[i];
            const angle = (i / this.pointCount) * FULL_ANGLE;

            // Calculate the ideal position on the circle
            const idealX = x + Math.cos(angle) * radius;
            const idealY = y + Math.sin(angle) * radius;

            // Current actual position
            const actualX = idealX + point.offsetX;
            const actualY = idealY + point.offsetY;

            // === Apply forces ===

            // 1. Spring force - pull back toward ideal position
            const springForceX = -point.offsetX * this.springStiffness;
            const springForceY = -point.offsetY * this.springStiffness;

            // 2. Velocity stretch - stretch in direction of movement
            let stretchForceX = 0;
            let stretchForceY = 0;
            if (speed > 1) {
                // Points in front get pushed out, points in back get pulled in
                const angleDiff = angle - velAngle;
                const stretchFactor = Math.cos(angleDiff) * speed * this.velocityStretch;
                stretchForceX = Math.cos(angle) * stretchFactor;
                stretchForceY = Math.sin(angle) * stretchFactor;
            }

            // 3. Wall collision - push points inward when touching walls
            let wallForceX = 0;
            let wallForceY = 0;

            if (borders) {
                // Left wall
                if (actualX < borders.left) {
                    const penetration = borders.left - actualX;
                    wallForceX = penetration * this.wallPushStrength;
                }
                // Right wall
                if (actualX > borders.right) {
                    const penetration = actualX - borders.right;
                    wallForceX = -penetration * this.wallPushStrength;
                }
                // Top wall
                if (actualY < borders.top) {
                    const penetration = borders.top - actualY;
                    wallForceY = penetration * this.wallPushStrength;
                }
                // Bottom wall
                if (actualY > borders.bottom) {
                    const penetration = actualY - borders.bottom;
                    wallForceY = -penetration * this.wallPushStrength;
                }
            }

            // 4. Merge attraction - stretch toward sibling cells that are close (about to merge)
            let mergeForceX = 0;
            let mergeForceY = 0;

            for (const sibling of siblingCells) {
                const dx = sibling.x - x;  // Direction to sibling cell center
                const dy = sibling.y - y;
                const dist = Math.sqrt(dx * dx + dy * dy);
                const combinedRadius = radius + sibling.radius;

                // When cells are close enough to potentially merge, stretch toward each other
                if (dist < combinedRadius * 1.5 && dist > 0) {
                    const angleToSibling = Math.atan2(dy, dx);
                    // Only affect points facing the sibling
                    let angleDiff = angle - angleToSibling;
                    while (angleDiff > Math.PI) angleDiff -= FULL_ANGLE;
                    while (angleDiff < -Math.PI) angleDiff += FULL_ANGLE;

                    const facing = Math.cos(angleDiff);
                    if (facing > 0.3) {
                        // Closer = stronger pull, facing = stronger pull
                        const proximity = 1 - (dist / (combinedRadius * 1.5));
                        const pullStrength = facing * proximity * 0.15;
                        mergeForceX = Math.cos(angleToSibling) * radius * pullStrength;
                        mergeForceY = Math.sin(angleToSibling) * radius * pullStrength;
                    }
                }
            }

            // 5. Collision with nearby objects (other cells, viruses)
            let collisionForceX = 0;
            let collisionForceY = 0;

            for (const obj of nearbyObjects) {
                const dx = actualX - obj.x;
                const dy = actualY - obj.y;
                const dist = Math.sqrt(dx * dx + dy * dy);

                // Small objects (food) have very slight effect, large objects (viruses) have more
                const isSmallObject = obj.radius < 15;

                // Expand collision area - detect when blob CENTER is near object, not just edge points
                const collisionRadius = obj.radius + radius * 0.8; // Include player radius

                if (dist < collisionRadius && dist > 0) {
                    const penetration = collisionRadius - dist;
                    const penetrationRatio = penetration / collisionRadius; // 0 at edge, 1 at center

                    // Food = very subtle, Virus = stronger bush effect
                    const pushStrength = isSmallObject
                        ? 0.003  // Very slight for food
                        : 0.05 + penetrationRatio * 0.5;  // Stronger for viruses

                    const pushX = (dx / dist) * penetration * pushStrength;
                    const pushY = (dy / dist) * penetration * pushStrength;
                    collisionForceX += pushX;
                    collisionForceY += pushY;
                }
            }

            // Apply all forces to velocity
            point.velocityX += springForceX + stretchForceX + wallForceX + collisionForceX + mergeForceX;
            point.velocityY += springForceY + stretchForceY + wallForceY + collisionForceY + mergeForceY;

            // Apply damping
            point.velocityX *= this.damping;
            point.velocityY *= this.damping;

            // Update offset
            point.offsetX += point.velocityX;
            point.offsetY += point.velocityY;

            // Clamp maximum deformation to prevent instability
            const maxOffset = radius * 0.25;
            const currentOffset = Math.sqrt(point.offsetX * point.offsetX + point.offsetY * point.offsetY);
            if (currentOffset > maxOffset) {
                const scale = maxOffset / currentOffset;
                point.offsetX *= scale;
                point.offsetY *= scale;
            }
        }

        // Neighbor smoothing pass - blend each point with its neighbors for cohesive movement
        const smoothingStrength = 0.3;
        const tempOffsets = this.points.map(p => ({ x: p.offsetX, y: p.offsetY }));

        for (let i = 0; i < this.pointCount; i++) {
            const prev = tempOffsets[(i - 1 + this.pointCount) % this.pointCount];
            const curr = tempOffsets[i];
            const next = tempOffsets[(i + 1) % this.pointCount];

            // Average with neighbors
            const avgX = (prev.x + curr.x + next.x) / 3;
            const avgY = (prev.y + curr.y + next.y) / 3;

            // Blend toward average
            this.points[i].offsetX = curr.x + (avgX - curr.x) * smoothingStrength;
            this.points[i].offsetY = curr.y + (avgY - curr.y) * smoothingStrength;
        }
    }

    /**
     * Get the deformed points for rendering
     * @returns {Array} Array of {x, y} points forming the blob outline
     */
    getPoints() {
        const result = [];
        for (let i = 0; i < this.pointCount; i++) {
            const point = this.points[i];
            const angle = (i / this.pointCount) * FULL_ANGLE;

            // Add spikes - alternating points stick out more
            const spikeOffset = (i % 2 === 0) ? 0 : this.baseRadius * this.spikeAmount;
            const spikedRadius = this.baseRadius + spikeOffset;

            result.push({
                x: this.centerX + Math.cos(angle) * spikedRadius + point.offsetX,
                y: this.centerY + Math.sin(angle) * spikedRadius + point.offsetY
            });
        }
        return result;
    }

    /**
     * Apply a directional gulp effect when eating food
     * Creates a subtle inward dimple at the point where food was absorbed
     * @param {number} foodX - X position of the eaten food
     * @param {number} foodY - Y position of the eaten food
     * @param {number} strength - Strength of the effect (default 2 for subtle)
     */
    applyGulp(foodX, foodY, strength = 2) {
        // Calculate angle from cell center to food
        const angleToFood = Math.atan2(foodY - this.centerY, foodX - this.centerX);

        for (let i = 0; i < this.pointCount; i++) {
            const pointAngle = (i / this.pointCount) * FULL_ANGLE;

            // Calculate how close this point is to where the food was eaten
            let angleDiff = pointAngle - angleToFood;
            // Normalize to -PI to PI
            while (angleDiff > Math.PI) angleDiff -= FULL_ANGLE;
            while (angleDiff < -Math.PI) angleDiff += FULL_ANGLE;

            // Points near the food get pulled inward (gulp), others slightly pushed out
            // Use a smooth falloff - points directly at food location get most effect
            const proximity = Math.cos(angleDiff); // 1 at food location, -1 on opposite side

            if (proximity > 0) {
                // Points near the food - pull inward slightly (the "gulp")
                const pullStrength = proximity * proximity * strength;
                this.points[i].velocityX -= Math.cos(pointAngle) * pullStrength;
                this.points[i].velocityY -= Math.sin(pointAngle) * pullStrength;
            } else {
                // Points on opposite side - very subtle outward push
                const pushStrength = Math.abs(proximity) * strength * 0.2;
                this.points[i].velocityX += Math.cos(pointAngle) * pushStrength;
                this.points[i].velocityY += Math.sin(pointAngle) * pushStrength;
            }
        }
    }

    /**
     * Apply an impulse to the blob (e.g., when eating food)
     * @param {number} strength - Strength of the impulse
     */
    applyImpulse(strength = 5) {
        for (let i = 0; i < this.pointCount; i++) {
            const angle = (i / this.pointCount) * FULL_ANGLE;
            // Random radial impulse
            const impulse = (Math.random() - 0.5) * strength;
            this.points[i].velocityX += Math.cos(angle) * impulse;
            this.points[i].velocityY += Math.sin(angle) * impulse;
        }
    }

    /**
     * Reset the soft body to a perfect circle
     */
    reset() {
        for (const point of this.points) {
            point.offsetX = 0;
            point.offsetY = 0;
            point.velocityX = 0;
            point.velocityY = 0;
        }
    }
}

// Manager to track soft bodies for multiple cells
class SoftBodyManager {
    constructor() {
        this.bodies = new Map(); // cellId -> SoftBody
    }

    /**
     * Get or create a soft body for a cell
     * @param {string} cellId - Unique identifier for the cell
     * @returns {SoftBody}
     */
    getBody(cellId) {
        if (!this.bodies.has(cellId)) {
            this.bodies.set(cellId, new SoftBody());
        }
        return this.bodies.get(cellId);
    }

    /**
     * Remove soft bodies that are no longer needed
     * @param {Set} activeCellIds - Set of currently active cell IDs
     */
    cleanup(activeCellIds) {
        for (const cellId of this.bodies.keys()) {
            if (!activeCellIds.has(cellId)) {
                this.bodies.delete(cellId);
            }
        }
    }

    /**
     * Clear all soft bodies
     */
    clear() {
        this.bodies.clear();
    }
}

/**
 * Manages food eating animations - food shrinks and moves toward cell center
 */
class FoodAnimationManager {
    constructor() {
        this.animations = [];       // Active animations
        this.previousFoodIds = new Set();  // Food IDs from last frame
    }

    /**
     * Check for eaten food and create animations
     * @param {Array} currentFoods - Current food list from server
     * @param {Array} cells - Player cells to find nearest cell for animation target
     * @param {function} getPosition - Function to convert world to screen coords
     * @param {SoftBodyManager} softBodyManager - To apply gulp effect
     */
    update(currentFoods, cells, getPosition, softBodyManager) {
        const currentFoodIds = new Set();
        const currentFoodMap = new Map();

        // Build current food map
        for (const food of currentFoods) {
            const foodId = `${food.x}_${food.y}`;
            currentFoodIds.add(foodId);
            currentFoodMap.set(foodId, food);
        }

        // Find food that disappeared (was eaten)
        for (const [foodId, foodData] of this.previousFoodMap || new Map()) {
            if (!currentFoodIds.has(foodId)) {
                // This food was eaten! Find the nearest cell
                const screenPos = getPosition(foodData);
                let nearestCell = null;
                let nearestDist = Infinity;

                for (const cell of cells) {
                    const dx = cell.x - screenPos.x;
                    const dy = cell.y - screenPos.y;
                    const dist = Math.sqrt(dx * dx + dy * dy);
                    if (dist < nearestDist) {
                        nearestDist = dist;
                        nearestCell = cell;
                    }
                }

                if (nearestCell && nearestDist < nearestCell.radius + 50) {
                    // Create eating animation (food shrinks toward cell center)
                    this.animations.push({
                        x: screenPos.x,
                        y: screenPos.y,
                        targetX: nearestCell.x,
                        targetY: nearestCell.y,
                        radius: foodData.radius,
                        hue: foodData.hue,
                        progress: 0,
                        duration: 10  // frames - slightly longer for smoother feel
                    });
                }
            }
        }

        // Store for next frame
        this.previousFoodMap = new Map();
        for (const food of currentFoods) {
            const foodId = `${food.x}_${food.y}`;
            this.previousFoodMap.set(foodId, { ...food });
        }
        this.previousFoodIds = currentFoodIds;
    }

    /**
     * Animate and draw eating animations
     * @param {object} graph - Canvas 2D context
     */
    draw(graph) {
        for (let i = this.animations.length - 1; i >= 0; i--) {
            const anim = this.animations[i];
            anim.progress++;

            // Easing function for smooth animation
            const t = anim.progress / anim.duration;
            const easeIn = t * t * t;  // Cubic ease-in (accelerates toward target)

            // Interpolate position toward target
            const x = anim.x + (anim.targetX - anim.x) * easeIn;
            const y = anim.y + (anim.targetY - anim.y) * easeIn;

            // Shrink radius
            const radius = anim.radius * (1 - easeIn);

            // Draw the shrinking food
            if (radius > 0.5) {
                graph.fillStyle = 'hsl(' + anim.hue + ', 100%, 50%)';
                graph.beginPath();
                graph.arc(x, y, radius, 0, Math.PI * 2);
                graph.fill();
            }

            // Remove completed animations
            if (anim.progress >= anim.duration) {
                this.animations.splice(i, 1);
            }
        }
    }

    /**
     * Clear all animations
     */
    clear() {
        this.animations = [];
        this.previousFoodIds.clear();
        this.previousFoodMap = new Map();
    }
}

// ============================================================================
// BlobWorld-style Soft Body System
// Based on joint/strain physics with smooth quadratic curve rendering
// ============================================================================

/**
 * Region - Tracks dirty rectangle for efficient rendering
 */
class Region {
    constructor() {
        this.left = 999999;
        this.top = 999999;
        this.right = 0;
        this.bottom = 0;
    }

    reset() {
        this.left = 999999;
        this.top = 999999;
        this.right = 0;
        this.bottom = 0;
    }

    inflate(x, y) {
        this.left = Math.min(this.left, x);
        this.top = Math.min(this.top, y);
        this.right = Math.max(this.right, x);
        this.bottom = Math.max(this.bottom, y);
    }
}

/**
 * Joint - Connection between nodes with strain physics
 */
class Joint {
    constructor(node, strength) {
        this.node = node;
        this.strength = strength;
        this.strain = { x: 0, y: 0 };
    }
}

/**
 * Helper function to get array element with offset (circular)
 */
function getArrayIndexByOffset(array, index, offset) {
    if (array[index + offset]) {
        return index + offset;
    }
    if (index + offset > array.length - 1) {
        return index - array.length + offset;
    }
    if (index + offset < 0) {
        return array.length + (index + offset);
    }
}

function getArrayElementByOffset(array, index, offset) {
    return array[getArrayIndexByOffset(array, index, offset)];
}

function distanceBetween(p1, p2) {
    const dx = p2.x - p1.x;
    const dy = p2.y - p1.y;
    return Math.sqrt(dx * dx + dy * dy);
}

/**
 * BlobWorldBody - Joint-based soft body with strain physics
 * Creates a more organic, jiggly blob effect compared to the spring-based SoftBody
 */
class BlobWorldBody {
    constructor(quality = 16) {
        this.position = { x: 0, y: 0 };
        this.velocity = { x: 0, y: 0 };
        this.radius = 85;
        this.nodes = [];
        this.rotation = { current: 0, target: 0 };

        this.dragNodeIndex = -1;
        this.lastSplitTime = 0;
        this.quality = quality;

        this.dirtyRegion = new Region();

        // Previous position for velocity calculation
        this.prevX = null;
        this.prevY = null;
        this.initFrames = 0;

        // Smooth radius tweening
        this.displayRadius = 0;
        this.targetRadius = 0;
        this.radiusTweenSpeed = 0.15;
    }

    generateNodes() {
        this.nodes = [];

        for (let i = 0; i < this.quality; i++) {
            const n = {
                normal: { x: 0, y: 0 },
                normalTarget: { x: 0, y: 0 },
                position: { x: this.position.x, y: this.position.y },
                ghost: { x: this.position.x, y: this.position.y },
                angle: 0,
                joints: []
            };

            this.nodes.push(n);
        }

        this.updateJoints();
        this.updateNormals();
    }

    updateJoints() {
        const s = 0.4; // Joint strength

        for (let i = 0; i < this.quality; i++) {
            const n = this.nodes[i];
            n.joints = [];

            // Connect to neighbors
            n.joints.push(new Joint(getArrayElementByOffset(this.nodes, i, -1), s));
            n.joints.push(new Joint(getArrayElementByOffset(this.nodes, i, 1), s));

            if (this.quality > 4) {
                n.joints.push(new Joint(getArrayElementByOffset(this.nodes, i, -2), s));
                n.joints.push(new Joint(getArrayElementByOffset(this.nodes, i, 2), s));
            }

            if (this.quality > 8) {
                n.joints.push(new Joint(getArrayElementByOffset(this.nodes, i, -3), s));
                n.joints.push(new Joint(getArrayElementByOffset(this.nodes, i, 3), s));
            }
        }
    }

    updateNormals() {
        for (let i = 0; i < this.quality; i++) {
            const n = this.nodes[i];

            let j;
            if (this.dragNodeIndex !== -1) {
                j = i - Math.round(this.dragNodeIndex);
                j = j < 0 ? this.quality + j : j;
            } else {
                j = i;
            }

            n.angle = ((j / this.quality) * Math.PI * 2) + this.rotation.target;

            n.normalTarget.x = Math.cos(n.angle) * this.radius;
            n.normalTarget.y = Math.sin(n.angle) * this.radius;

            if (n.normal.x === 0 && n.normal.y === 0) {
                n.normal.x = n.normalTarget.x;
                n.normal.y = n.normalTarget.y;
            }
        }
    }

    /**
     * Update the blob physics
     * @param {number} x - Center X position (screen coords)
     * @param {number} y - Center Y position (screen coords)
     * @param {number} radius - Base radius of the cell
     * @param {object} borders - Map borders {left, right, top, bottom}
     * @param {Array} nearbyObjects - Optional array of nearby objects to collide with
     * @param {Array} siblingCells - Other cells from same player for merge effects
     */
    update(x, y, radius, borders, nearbyObjects = [], siblingCells = []) {
        // Initialize nodes on first update
        if (this.nodes.length === 0) {
            this.position.x = x;
            this.position.y = y;
            this.radius = radius;
            this.displayRadius = radius;
            this.generateNodes();
        }

        // Wait a few frames before enabling physics
        if (this.initFrames < 10) {
            this.prevX = x;
            this.prevY = y;
            this.position.x = x;
            this.position.y = y;
            this.targetRadius = radius;
            this.displayRadius = radius;
            this.radius = radius;
            this.initFrames++;

            // Still update node positions
            for (let i = 0; i < this.nodes.length; i++) {
                const node = this.nodes[i];
                node.position.x = x + node.normal.x;
                node.position.y = y + node.normal.y;
                node.ghost.x = node.position.x;
                node.ghost.y = node.position.y;
            }
            return;
        }

        // Calculate velocity from position change
        if (this.prevX !== null) {
            this.velocity.x = (x - this.prevX) * 0.3;
            this.velocity.y = (y - this.prevY) * 0.3;
        }

        this.prevX = x;
        this.prevY = y;

        // Smooth radius tweening
        this.targetRadius = radius;
        if (this.displayRadius === 0) {
            this.displayRadius = radius;
        } else {
            this.displayRadius += (this.targetRadius - this.displayRadius) * this.radiusTweenSpeed;
        }

        // Always update radius and normals when radius changes
        const oldRadius = this.radius;
        this.radius = this.displayRadius;

        // Update normals whenever radius changes (this makes the blob grow/shrink)
        if (Math.abs(this.radius - oldRadius) > 0.1) {
            this.updateNormals();
        }

        const friction = { x: 1.035, y: 1.035 };

        // Enforce world bounds
        if (borders) {
            if (x > borders.right) {
                this.velocity.x -= (x - borders.right) * 0.04;
                friction.y += 0.035;
            } else if (x < borders.left) {
                this.velocity.x += Math.abs(borders.left - x) * 0.04;
                friction.y += 0.035;
            }

            if (y + (this.radius * 0.25) > borders.bottom) {
                this.velocity.y -= (y + (this.radius * 0.25) - borders.bottom) * 0.04;
                friction.x += 0.015;
            } else if (y < borders.top) {
                this.velocity.y += Math.abs(borders.top - y) * 0.04;
                friction.x += 0.015;
            }
        }

        // Collision with nearby objects (viruses, other cells)
        for (const obj of nearbyObjects) {
            const dx = x - obj.x;
            const dy = y - obj.y;
            const dist = Math.sqrt(dx * dx + dy * dy);
            const collisionDist = this.radius + obj.radius * 0.5;

            if (dist < collisionDist && dist > 0) {
                const penetration = collisionDist - dist;
                const pushStrength = 0.02;
                this.velocity.x += (dx / dist) * penetration * pushStrength;
                this.velocity.y += (dy / dist) * penetration * pushStrength;
            }
        }

        // Apply friction
        this.velocity.x /= friction.x;
        this.velocity.y /= friction.y;

        // Apply velocity to position
        this.position.x = x + this.velocity.x;
        this.position.y = y + this.velocity.y;

        // Update all node ghosts (previous positions)
        for (let i = 0; i < this.nodes.length; i++) {
            const node = this.nodes[i];
            node.ghost.x = node.position.x;
            node.ghost.y = node.position.y;
        }

        // Calculate rotation based on movement direction
        const speed = Math.sqrt(this.velocity.x * this.velocity.x + this.velocity.y * this.velocity.y);
        if (speed > 0.5) {
            this.rotation.target = Math.atan2(this.velocity.y, this.velocity.x);
            this.rotation.current += (this.rotation.target - this.rotation.current) * 0.1;
            this.updateNormals();
        }

        // Node physics calculation loop
        for (let i = 0; i < this.nodes.length; i++) {
            const node = this.nodes[i];

            // Move toward the normal target
            node.normal.x += (node.normalTarget.x - node.normal.x) * 0.05;
            node.normal.y += (node.normalTarget.y - node.normal.y) * 0.05;

            // New position starts at blob center
            const position = { x: this.position.x, y: this.position.y };

            // Apply joint strain physics
            for (let j = 0; j < node.joints.length; j++) {
                const joint = node.joints[j];

                // Calculate strain on joints
                const strainX = ((joint.node.ghost.x - node.ghost.x) - (joint.node.normal.x - node.normal.x));
                const strainY = ((joint.node.ghost.y - node.ghost.y) - (joint.node.normal.y - node.normal.y));

                joint.strain.x += (strainX - joint.strain.x) * 0.3;
                joint.strain.y += (strainY - joint.strain.y) * 0.3;

                position.x += joint.strain.x * joint.strength;
                position.y += joint.strain.y * joint.strength;
            }

            // Offset by the normal
            position.x += node.normal.x;
            position.y += node.normal.y;

            // Apply calculated position with easing
            node.position.x += (position.x - node.position.x) * 0.1;
            node.position.y += (position.y - node.position.y) * 0.1;

            // Limit to screen bounds
            if (borders) {
                node.position.x = Math.max(Math.min(node.position.x, borders.right), borders.left);
                node.position.y = Math.max(Math.min(node.position.y, borders.bottom), borders.top);
            }

            // Expand dirty region
            this.dirtyRegion.inflate(node.position.x, node.position.y);
        }
    }

    /**
     * Get the deformed points for rendering
     * @returns {Array} Array of {x, y} points forming the blob outline
     */
    getPoints() {
        const result = [];
        for (let i = 0; i < this.nodes.length; i++) {
            result.push({
                x: this.nodes[i].position.x,
                y: this.nodes[i].position.y
            });
        }
        return result;
    }

    /**
     * Apply an impulse to the blob (e.g., when eating food)
     * Affects the joint strain for a more organic response
     */
    applyImpulse(strength = 5) {
        for (let i = 0; i < this.nodes.length; i++) {
            const angle = (i / this.nodes.length) * Math.PI * 2;
            const impulse = (Math.random() - 0.5) * strength;

            // Apply to velocity for global effect
            this.velocity.x += Math.cos(angle) * impulse * 0.1;
            this.velocity.y += Math.sin(angle) * impulse * 0.1;
        }
    }

    /**
     * Apply a directional gulp effect when eating food
     */
    applyGulp(foodX, foodY, strength = 2) {
        const angleToFood = Math.atan2(foodY - this.position.y, foodX - this.position.x);

        for (let i = 0; i < this.nodes.length; i++) {
            const node = this.nodes[i];
            const pointAngle = (i / this.nodes.length) * Math.PI * 2;

            let angleDiff = pointAngle - angleToFood;
            while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
            while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;

            const proximity = Math.cos(angleDiff);

            if (proximity > 0) {
                // Pull inward at the eating point
                const pullStrength = proximity * proximity * strength * 0.3;
                node.normal.x -= Math.cos(pointAngle) * pullStrength;
                node.normal.y -= Math.sin(pointAngle) * pullStrength;
            }
        }
    }

    /**
     * Reset the blob to a perfect circle
     */
    reset() {
        this.velocity.x = 0;
        this.velocity.y = 0;
        this.rotation.current = 0;
        this.rotation.target = 0;
        this.updateNormals();

        for (const node of this.nodes) {
            node.normal.x = node.normalTarget.x;
            node.normal.y = node.normalTarget.y;
            for (const joint of node.joints) {
                joint.strain.x = 0;
                joint.strain.y = 0;
            }
        }
    }
}

/**
 * Manager for BlobWorld-style bodies
 */
class BlobWorldManager {
    constructor() {
        this.bodies = new Map(); // cellId -> BlobWorldBody
    }

    /**
     * Get or create a blob body for a cell
     * @param {string} cellId - Unique identifier for the cell
     * @returns {BlobWorldBody}
     */
    getBody(cellId) {
        if (!this.bodies.has(cellId)) {
            this.bodies.set(cellId, new BlobWorldBody());
        }
        return this.bodies.get(cellId);
    }

    /**
     * Remove bodies that are no longer needed
     * @param {Set} activeCellIds - Set of currently active cell IDs
     */
    cleanup(activeCellIds) {
        for (const cellId of this.bodies.keys()) {
            if (!activeCellIds.has(cellId)) {
                this.bodies.delete(cellId);
            }
        }
    }

    /**
     * Clear all bodies
     */
    clear() {
        this.bodies.clear();
    }
}

module.exports = {
    SoftBody,
    SoftBodyManager,
    FoodAnimationManager,
    // New BlobWorld-style exports
    BlobWorldBody,
    BlobWorldManager,
    Region,
    Joint
};
