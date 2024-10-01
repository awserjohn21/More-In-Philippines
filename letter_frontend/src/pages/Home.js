import React from 'react';
import { Container } from 'react-bootstrap';

import Banner from '../components/Banner';
import Services from '../components/Services';

export default function Home() {
    return (
        <>
            <Container>
                <Banner />
            </Container>
            <Services/>
        </>
    );
};