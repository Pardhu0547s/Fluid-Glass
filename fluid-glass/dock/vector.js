export const Vector = class {
    constructor(components = [0, 0, 0]) {
        this.components = [...components];
        while (this.components.length < 3) {
            this.components.push(0);
        }
    }

    get x() {
        return this.components[0];
    }

    set x(value) {
        this.components[0] = value;
    }

    get y() {
        return this.components[1];
    }

    set y(value) {
        this.components[1] = value;
    }

    get z() {
        return this.components[2];
    }

    set z(value) {
        this.components[2] = value;
    }

    add(otherVector) {
        if (this.components.length !== otherVector.components.length) {
            throw new Error('Vectors must be of the same length for addition.');
        }

        const result = [];
        for (let i = 0; i < this.components.length; i++) {
            result.push(this.components[i] + otherVector.components[i]);
        }
        return new Vector(result);
    }

    subtract(otherVector) {
        if (this.components.length !== otherVector.components.length) {
            throw new Error('Vectors must be of the same length for subtraction.');
        }

        const result = [];
        for (let i = 0; i < this.components.length; i++) {
            result.push(this.components[i] - otherVector.components[i]);
        }
        return new Vector(result);
    }

    multiplyScalar(scalar) {
        const result = this.components.map((component) => component * scalar);
        return new Vector(result);
    }

    magnitude() {
        return Math.sqrt(this.components.reduce((acc, val) => acc + val ** 2, 0));
    }

    normalize() {
        const mag = this.magnitude();
        if (mag === 0) {
            throw new Error('Cannot normalize the zero vector.');
        }
        return this.multiplyScalar(1 / mag);
    }
};
