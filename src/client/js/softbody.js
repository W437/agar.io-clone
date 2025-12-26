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

        // Physics parameters - bush-like wobbly movement
        this.springStiffness = 0.12;  // Springy like the virus bush
        this.damping = 0.88;          // More bounce
        this.wallPushStrength = 0.03; // Gentle wall response
        this.velocityStretch = 0.08;  // Some stretch when moving
        this.spikeAmount = 0.12;      // How much spikes stick out (0 = none, 0.2 = big spikes)

        // Previous position for velocity calculation
        this.prevX = null;
        this.prevY = null;
        this.initFrames = 0;  // Count frames to settle before physics kicks in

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
    update(x, y, radius, borders, nearbyObjects = []) {
        // Wait a few frames before enabling physics so blob starts still
        if (this.initFrames < 30) {
            this.prevX = x;
            this.prevY = y;
            this.centerX = x;
            this.centerY = y;
            this.baseRadius = radius;
            this.initFrames++;
            return; // Skip physics during init period
        }

        // Calculate velocity from position change
        const velX = x - this.prevX;
        const velY = y - this.prevY;

        this.centerX = x;
        this.centerY = y;
        this.baseRadius = radius;
        this.prevX = x;
        this.prevY = y;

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

            // 4. Collision with nearby objects (other cells, viruses)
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
            point.velocityX += springForceX + stretchForceX + wallForceX + collisionForceX;
            point.velocityY += springForceY + stretchForceY + wallForceY + collisionForceY;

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

module.exports = { SoftBody, SoftBodyManager, FoodAnimationManager };
